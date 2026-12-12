"""Your account: accepting the terms of use, and deleting the account (Google Play and the App
Store require deletion in the app).

`DELETE /me` removes everything the user has here (their transcriptions, score versions, push
tokens, subscription records and every stored file), then their RevenueCat customer and their
Clerk sign-in. A store subscription keeps billing until it is cancelled in the store; the app
says so before deleting. It is safe to repeat: if Clerk
can't be reached, the app calls it again and only the Clerk step is left to do.
"""

import json
import logging
import urllib.error
import urllib.request
from datetime import UTC, datetime

from fastapi import APIRouter, HTTPException, status
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from api.auth import CurrentUserDep
from api.billing import CustomersDep
from api.deps import ApiSettingsDep, SessionDep, StoreDep
from api.schemas import AcceptTermsRequest, UsageDataRequest
from tabscribe_platform.db import AdminAction, BillingEvent, User
from tabscribe_platform.storage import user_prefix

router = APIRouter(prefix="/me", tags=["me"])
logger = logging.getLogger(__name__)

# The terms of use and privacy policy in force (infra/site/terms.html carries the same date).
# Changing them means a new version here: every user accepts again before their next upload.
TERMS_VERSION = "2026-11-11"
TERMS_REQUIRED = "accept the terms of use before uploading"

CLERK_API = "https://api.clerk.com/v1"
# Cloudflare in front of Clerk refuses Python's default "Python-urllib" agent (error 1010).
USER_AGENT = "riffscribe-api/1.0"


def terms_accepted(session: Session, user_id: str) -> bool:
    accepted = session.scalar(select(User.terms_version).where(User.id == user_id))
    return accepted == TERMS_VERSION


@router.put("/terms", status_code=status.HTTP_204_NO_CONTENT)
def accept_terms(body: AcceptTermsRequest, user: CurrentUserDep, session: SessionDep) -> None:
    """The user confirms the terms (they have the right to use what they upload, ADR-0009)."""
    if body.version != TERMS_VERSION:  # an app showing old terms must show the new ones first
        raise HTTPException(status.HTTP_409_CONFLICT, f"the current terms are {TERMS_VERSION}")
    now = datetime.now(UTC)
    session.execute(
        insert(User)
        .values(id=user.id, terms_version=TERMS_VERSION, terms_accepted_at=now)
        .on_conflict_do_update(
            index_elements=[User.id],
            set_={"terms_version": TERMS_VERSION, "terms_accepted_at": now},
        )
    )
    session.commit()
    logger.info("terms accepted", extra={"terms_version": TERMS_VERSION})


def shares_usage_data(session: Session, user_id: str) -> bool:
    opted_out = session.scalar(select(User.analytics_opt_out).where(User.id == user_id))
    return not opted_out


@router.put("/usage-data", status_code=status.HTTP_204_NO_CONTENT)
def set_usage_data(body: UsageDataRequest, user: CurrentUserDep, session: SessionDep) -> None:
    """ "Share usage data" in Account (ADR-0017). Off stops the server's analytics events for
    this user; the app stops its own."""
    session.execute(
        insert(User)
        .values(id=user.id, analytics_opt_out=not body.share)
        .on_conflict_do_update(index_elements=[User.id], set_={"analytics_opt_out": not body.share})
    )
    session.commit()
    logger.info("usage data sharing set", extra={"share": body.share})


@router.delete("", status_code=status.HTTP_204_NO_CONTENT)
def delete_account(
    user: CurrentUserDep,
    session: SessionDep,
    store: StoreDep,
    settings: ApiSettingsDep,
    customers: CustomersDep,
) -> None:
    # The database first (jobs, versions, push tokens and subscriptions cascade from the user),
    # then files: a failure afterwards can leave unreachable files, never a user without theirs.
    # Admin actions and billing events about the user go too: the privacy policy promises
    # everything is deleted.
    session.execute(delete(User).where(User.id == user.id))
    session.execute(delete(AdminAction).where(AdminAction.target_user_id == user.id))
    session.execute(delete(BillingEvent).where(BillingEvent.user_ids.contains([user.id])))
    session.commit()
    try:
        removed = store.delete_prefix(user_prefix(user.id))
    except Exception:
        logger.exception("could not delete the account's files")
        removed = -1
    logger.info("account data deleted", extra={"objects": removed})

    if customers is not None:  # the purchase history RevenueCat keeps for us
        try:
            customers.delete(user.id)
        except Exception as exc:
            logger.exception("could not delete the RevenueCat customer")
            raise HTTPException(
                status.HTTP_502_BAD_GATEWAY,
                "your data is deleted, but removing your purchase history failed; try again",
            ) from exc

    if settings.posthog_personal_api_key is not None:  # usage analytics (ADR-0017)
        try:
            delete_posthog_person(
                user.id,
                host=settings.posthog_app_host,
                project_id=settings.posthog_project_id,
                key=settings.posthog_personal_api_key.get_secret_value(),
            )
        except Exception as exc:
            logger.exception("could not delete the PostHog person")
            raise HTTPException(
                status.HTTP_502_BAD_GATEWAY,
                "your data is deleted, but removing your usage data failed; try again",
            ) from exc

    if settings.clerk_secret_key is None:  # local runs and tests: no Clerk account to delete
        return
    try:
        delete_clerk_user(user.id, settings.clerk_secret_key.get_secret_value())
    except Exception as exc:
        logger.exception("could not delete the Clerk user")
        raise HTTPException(
            status.HTTP_502_BAD_GATEWAY,
            "your data is deleted, but signing you out of Riffscribe for good failed; try again",
        ) from exc
    logger.info("account deleted")


def delete_posthog_person(user_id: str, *, host: str, project_id: str, key: str) -> None:
    """PostHog's bulk delete: the person with this distinct ID (our user ID) and their events.
    PostHog queues it (events go within days); a person PostHog never saw counts as done."""
    if not project_id:
        raise ValueError("POSTHOG_PROJECT_ID is not set")
    request = urllib.request.Request(
        f"{host.rstrip('/')}/api/projects/{project_id}/persons/bulk_delete/",
        method="POST",
        data=json.dumps({"distinct_ids": [user_id], "delete_events": True}).encode(),
        headers={
            "Authorization": f"Bearer {key}",
            "Content-Type": "application/json",
            "User-Agent": USER_AGENT,
        },
    )
    with urllib.request.urlopen(request, timeout=10) as response:
        body = json.loads(response.read() or b"{}")
    if isinstance(body, dict) and body.get("deletion_errors"):
        raise RuntimeError(f"PostHog could not delete: {body['deletion_errors']}")


def delete_clerk_user(user_id: str, secret_key: str) -> None:
    """Clerk's Backend API: DELETE /users/{id}. A user that is already gone counts as done."""
    request = urllib.request.Request(
        f"{CLERK_API}/users/{user_id}",
        method="DELETE",
        headers={"Authorization": f"Bearer {secret_key}", "User-Agent": USER_AGENT},
    )
    try:
        with urllib.request.urlopen(request, timeout=10) as response:
            json.loads(response.read() or b"{}")
    except urllib.error.HTTPError as error:
        if error.code != status.HTTP_404_NOT_FOUND:
            raise

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Response, status
from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor
from sqlalchemy import text

from api import account, admin, billing, jobs, push, versions
from api.auth import CurrentUserDep
from api.deps import ApiSettingsDep, LimiterDep, QueueDep, RedisDep, SessionDep
from api.observability import metrics_response, time_requests
from api.plans import SubscriptionState, plan_of
from api.revenuecat import PROMOTIONAL
from api.schemas import MeOut, PlanLimitsOut, SubscriptionOut
from tabscribe_platform.jobqueue import Priority
from tabscribe_platform.observability import configure_logging, configure_tracing


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    configure_logging("api")
    configure_tracing("api")
    yield


app = FastAPI(title="TabScribe API", version="0.1.0", lifespan=lifespan)
app.include_router(jobs.router)
app.include_router(push.router)
app.include_router(versions.router)
app.include_router(account.router)
app.include_router(billing.router)
app.include_router(admin.config_router)
app.include_router(admin.router)
app.middleware("http")(time_requests)
# One span per request; the submit span becomes the root of the job's trace.
FastAPIInstrumentor.instrument_app(app, excluded_urls="healthz,readyz,metrics")


@app.get("/healthz")
def healthz() -> dict[str, str]:
    """Liveness: the process is up."""
    return {"status": "ok"}


@app.get("/readyz")
def readyz(session: SessionDep, redis_client: RedisDep) -> dict[str, str]:
    """Readiness: Postgres and Redis answer. Object storage isn't checked: it's a remote service
    whose outage shouldn't take every API instance out of the load balancer."""
    try:
        session.execute(text("SELECT 1"))
        redis_client.ping()
    except Exception as exc:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "not ready") from exc
    return {"status": "ok"}


@app.get("/metrics", include_in_schema=False)
def metrics(queue: QueueDep) -> Response:
    """Prometheus metrics (internal: not routed to clients)."""
    return metrics_response(queue)


@app.get("/me")
def me(
    user: CurrentUserDep, limiter: LimiterDep, limits: ApiSettingsDep, session: SessionDep
) -> MeOut:
    """Who the bearer token belongs to, their plan and its limits, this month's usage, and whether
    the terms are accepted."""
    plan = plan_of(session, user.id, limits)
    return MeOut(
        user_id=user.id,
        plan=plan.plan,
        plan_source=plan.source,
        limits=PlanLimitsOut(
            jobs_per_month=plan.limits.jobs_per_month,
            max_clip_s=plan.limits.max_clip_s,
            max_upload_bytes=plan.limits.max_upload_bytes,
            priority=plan.limits.priority is Priority.HIGH,
        ),
        subscription=_subscription_out(plan.subscription),
        jobs_this_month=limiter.monthly_jobs_used(user.id),
        jobs_per_month=plan.limits.jobs_per_month or limits.free_jobs_per_month,
        terms_version=account.TERMS_VERSION,
        terms_accepted=account.terms_accepted(session, user.id),
        share_usage_data=account.shares_usage_data(session, user.id),
    )


def _subscription_out(state: SubscriptionState | None) -> SubscriptionOut | None:
    if state is None:
        return None
    sub = state.row
    return SubscriptionOut(
        store=sub.store,
        product_id=sub.product_id,
        active=state.active,
        in_trial=sub.period_type == "trial",
        expires_at=sub.expires_at,
        will_renew=(
            state.active
            and sub.unsubscribed_at is None
            and sub.refunded_at is None
            and sub.store != PROMOTIONAL
        ),
        billing_issue=sub.billing_issue_at is not None,
        refunded=sub.refunded_at is not None,
    )

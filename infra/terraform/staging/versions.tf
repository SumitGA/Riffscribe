terraform {
  required_version = ">= 1.10" # use_lockfile
  required_providers {
    openstack = {
      source  = "terraform-provider-openstack/openstack"
      version = "~> 3.0"
    }
  }
  # State lives in R2, locked during each run (ADR-0018). The R2 token and endpoint come from
  # the `riffscribe-tfstate` profile in ~/.aws/credentials and ~/.aws/config, never from
  # this repo (docs/staging.md).
  backend "s3" {
    bucket       = "riffscribe-tfstate"
    key          = "staging/terraform.tfstate"
    region       = "auto"
    profile      = "riffscribe-tfstate"
    use_lockfile = true
    # R2 speaks the S3 API but isn't AWS: skip the AWS-only checks.
    use_path_style              = true
    skip_credentials_validation = true
    skip_region_validation      = true
    skip_requesting_account_id  = true
    skip_metadata_api_check     = true
    skip_s3_checksum            = true
  }
}

# Credentials come from clouds.yaml (~/.config/openstack/clouds.yaml), never from this repo.
# The lab's public endpoints sit behind Cloudflare's proxy, which doesn't forward OpenStack's
# ports, so every call uses the internal endpoints over the LAN (the provider ignores
# clouds.yaml's `interface`).
provider "openstack" {
  cloud         = var.cloud
  endpoint_type = "internal"
}

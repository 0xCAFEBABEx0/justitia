# Temporary: remove this file in a follow-up pull request once the apply has run and `terraform plan` says
# `No changes.` (as with the earlier imports, infra/README.md "Making a change").
#
# Cloudflare deploys the Free Managed Ruleset on Free zones by default, so the zone may already have an entrypoint
# ruleset for the http_request_firewall_managed phase (module.site.cloudflare_ruleset.waf_managed). Creating it again
# would fail, so the existing one, if any, is imported. A zone has at most one entrypoint ruleset per phase, so the
# map below has one element or none: with one, the plan shows "1 to import"; with none, it shows the ruleset "will be
# created". The list of the zone's rulesets does not include their rules; the plan compares those after the import.
data "cloudflare_rulesets" "zone" {
  zone_id = data.cloudflare_zone.site.zone_id
}

import {
  for_each = {
    for r in data.cloudflare_rulesets.zone.rulesets : r.id => r.id
    if r.kind == "zone" && r.phase == "http_request_firewall_managed"
  }
  to = module.site.cloudflare_ruleset.waf_managed
  id = "zones/${data.cloudflare_zone.site.zone_id}/${each.value}"
}

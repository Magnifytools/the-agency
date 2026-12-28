"""Current deployment plan, composed from immutable schema steps."""
from sqlalchemy import text

from backend.startup import schema_baseline
from backend.startup.client_brand_terms_schema import MIGRATION as CLIENT_BRAND_TERMS_MIGRATION
from backend.startup.client_seo_page_groups_schema import MIGRATION as CLIENT_SEO_PAGE_GROUPS_MIGRATION
from backend.startup.client_onboarding_schema import (
    MIGRATION as CLIENT_ONBOARDING_MIGRATION,
)
from backend.startup.client_share_link_schema import MIGRATION as CLIENT_SHARE_LINK_MIGRATION
from backend.startup.credentials_schema import MIGRATION as CREDENTIALS_MIGRATION
from backend.startup.inbox_recovery_schema_v2 import (
    MIGRATION as INBOX_RECOVERY_MIGRATION,
)
from backend.startup.ga4_schema import MIGRATION as GA4_MIGRATION
from backend.startup.gsc_detail_schema import MIGRATION as GSC_DETAIL_MIGRATION
from backend.startup.gsc_query_monthly_schema import MIGRATION as GSC_QUERY_MONTHLY_MIGRATION
from backend.startup.gsc_accounts_schema import MIGRATION as GSC_ACCOUNTS_MIGRATION
from backend.startup.gsc_schema import MIGRATION as GSC_MIGRATION
from backend.startup.job_runtime_schema import MIGRATION as JOB_RUNTIME_MIGRATION
from backend.startup.leads_engine_schema import MIGRATION as LEADS_ENGINE_MIGRATION
from backend.startup.phase0_retirement_schema import MIGRATION as PHASE0_RETIREMENT_MIGRATION
from backend.startup.project_review_schema import MIGRATION as PROJECT_REVIEW_MIGRATION
from backend.startup.report_policy_cadences_schema import (
    MIGRATION as REPORT_POLICY_CADENCES_MIGRATION,
)
from backend.startup.report_policy_legacy_retirement_schema import (
    MIGRATION as REPORT_POLICY_LEGACY_RETIREMENT_MIGRATION,
)
from backend.startup.schema_runner import run_schema_migrations
from backend.startup.task_comment_ai_draft_schema import MIGRATION as TASK_COMMENT_AI_DRAFT_MIGRATION
from backend.startup.task_procedure_schema import MIGRATION as TASK_PROCEDURE_MIGRATION
from backend.startup.task_retirement_schema import (
    MIGRATION as TASK_RETIREMENT_MIGRATION,
)
from backend.startup.usage_origin_schema import MIGRATION as USAGE_ORIGIN_MIGRATION
from backend.startup.vigil_schema import MIGRATION as VIGIL_MIGRATION
from backend.startup.vigil_retirement_schema import MIGRATION as VIGIL_RETIREMENT_MIGRATION
from backend.startup.web_changes_schema import MIGRATION as WEB_CHANGES_MIGRATION
from backend.startup.web_changes_toggle_schema import MIGRATION as WEB_CHANGES_TOGGLE_MIGRATION
from backend.startup.web_uptime_schema import MIGRATION as WEB_UPTIME_MIGRATION
from backend.startup.app_suggestions_schema import MIGRATION as APP_SUGGESTIONS_MIGRATION
from backend.startup.app_suggestion_images_schema import MIGRATION as APP_SUGGESTION_IMAGES_MIGRATION
from backend.startup.seo_annotations_schema import MIGRATION as SEO_ANNOTATIONS_MIGRATION
from backend.startup.web_health_schema import MIGRATION as WEB_HEALTH_MIGRATION
from backend.startup.client_scope_requests_schema import MIGRATION as CLIENT_SCOPE_REQUESTS_MIGRATION
from backend.startup.project_hours_carryover_schema import MIGRATION as PROJECT_HOURS_CARRYOVER_MIGRATION
from backend.startup.digest_seo_detail_schema import MIGRATION as DIGEST_SEO_DETAIL_MIGRATION
from backend.startup.credentials_totp_schema import MIGRATION as CREDENTIALS_TOTP_MIGRATION
from backend.startup.task_sort_rank_schema import MIGRATION as TASK_SORT_RANK_MIGRATION
from backend.startup.task_time_blocks_schema import MIGRATION as TASK_TIME_BLOCKS_MIGRATION
from backend.startup.calendar_blocks_sync_schema import MIGRATION as CALENDAR_BLOCKS_SYNC_MIGRATION
from backend.startup.task_recurrence_rules_schema import MIGRATION as TASK_RECURRENCE_RULES_MIGRATION
from backend.startup.credentials_notes_schema import MIGRATION as CREDENTIALS_NOTES_MIGRATION
from backend.startup.lead_status_history_schema import MIGRATION as LEAD_STATUS_HISTORY_MIGRATION
from backend.startup.local_reports_schema import MIGRATION as LOCAL_REPORTS_MIGRATION
from backend.startup.client_bing_schema import MIGRATION as CLIENT_BING_MIGRATION
from backend.startup.digest_period_skips_schema import MIGRATION as DIGEST_PERIOD_SKIPS_MIGRATION
from backend.startup.engine_integration_schema import MIGRATION as ENGINE_INTEGRATION_MIGRATION
from backend.startup.alert_settings_notify_retirement_schema import (
    MIGRATION as ALERT_SETTINGS_NOTIFY_RETIREMENT_MIGRATION,
)
from backend.startup.the_engine_retirement_schema import MIGRATION as THE_ENGINE_RETIREMENT_MIGRATION
from backend.startup.client_report_profile_schema import MIGRATION as CLIENT_REPORT_PROFILE_MIGRATION
from backend.startup.digest_kpi_snapshot_schema import MIGRATION as DIGEST_KPI_SNAPSHOT_MIGRATION
from backend.startup.project_phase_roadmap_schema import MIGRATION as PROJECT_PHASE_ROADMAP_MIGRATION
from backend.startup.google_business_schema import MIGRATION as GOOGLE_BUSINESS_MIGRATION
from backend.startup.seo_annotations_timeline_schema import MIGRATION as SEO_ANNOTATIONS_TIMELINE_MIGRATION
from backend.startup.client_docs_schema import MIGRATION as CLIENT_DOCS_MIGRATION
from backend.startup.user_client_access_schema import MIGRATION as USER_CLIENT_ACCESS_MIGRATION

from backend.startup.app_suggestion_files_schema import MIGRATION as APP_SUGGESTION_FILES_MIGRATION

MIGRATIONS = (
    *schema_baseline.MIGRATIONS, JOB_RUNTIME_MIGRATION, INBOX_RECOVERY_MIGRATION,
    TASK_RETIREMENT_MIGRATION, CLIENT_ONBOARDING_MIGRATION, PROJECT_REVIEW_MIGRATION,
    USAGE_ORIGIN_MIGRATION, GSC_MIGRATION, TASK_PROCEDURE_MIGRATION,
    PHASE0_RETIREMENT_MIGRATION, VIGIL_MIGRATION, GSC_ACCOUNTS_MIGRATION, GA4_MIGRATION,
    TASK_COMMENT_AI_DRAFT_MIGRATION, CLIENT_SHARE_LINK_MIGRATION,
    CREDENTIALS_MIGRATION, REPORT_POLICY_CADENCES_MIGRATION,
    REPORT_POLICY_LEGACY_RETIREMENT_MIGRATION, WEB_UPTIME_MIGRATION, GSC_DETAIL_MIGRATION,
    CLIENT_BRAND_TERMS_MIGRATION, WEB_CHANGES_MIGRATION, GSC_QUERY_MONTHLY_MIGRATION,
    CLIENT_SEO_PAGE_GROUPS_MIGRATION, LEADS_ENGINE_MIGRATION, WEB_CHANGES_TOGGLE_MIGRATION,
    VIGIL_RETIREMENT_MIGRATION, APP_SUGGESTIONS_MIGRATION, APP_SUGGESTION_IMAGES_MIGRATION,
    SEO_ANNOTATIONS_MIGRATION,
    WEB_HEALTH_MIGRATION,
    CLIENT_SCOPE_REQUESTS_MIGRATION, PROJECT_HOURS_CARRYOVER_MIGRATION,
    DIGEST_SEO_DETAIL_MIGRATION,
    CREDENTIALS_TOTP_MIGRATION,
    TASK_SORT_RANK_MIGRATION, TASK_TIME_BLOCKS_MIGRATION,
    ALERT_SETTINGS_NOTIFY_RETIREMENT_MIGRATION,
    CALENDAR_BLOCKS_SYNC_MIGRATION,
    TASK_RECURRENCE_RULES_MIGRATION,
    CREDENTIALS_NOTES_MIGRATION,
    LEAD_STATUS_HISTORY_MIGRATION,
    LOCAL_REPORTS_MIGRATION,
    CLIENT_BING_MIGRATION,
    DIGEST_PERIOD_SKIPS_MIGRATION,
    ENGINE_INTEGRATION_MIGRATION,
    THE_ENGINE_RETIREMENT_MIGRATION,
    CLIENT_REPORT_PROFILE_MIGRATION,
    DIGEST_KPI_SNAPSHOT_MIGRATION,
    PROJECT_PHASE_ROADMAP_MIGRATION,
    GOOGLE_BUSINESS_MIGRATION,
    SEO_ANNOTATIONS_TIMELINE_MIGRATION,
    CLIENT_DOCS_MIGRATION,
    USER_CLIENT_ACCESS_MIGRATION,
    APP_SUGGESTION_FILES_MIGRATION,
)
EXPECTED_SCHEMA_VERSION = MIGRATIONS[-1].version


async def migrate_schema(engine):
    await run_schema_migrations(engine, MIGRATIONS, schema_baseline.preflight)


async def check_deployment_ready(engine):
    async with engine.connect() as conn:
        rows = (await conn.execute(text(
            "SELECT version,checksum FROM agency_schema_versions ORDER BY version"
        ))).all()
        if list(rows) != sorted((m.version, m.checksum) for m in MIGRATIONS):
            raise RuntimeError("Required schema migration revision is not applied")
        for migration in MIGRATIONS:
            await migration.verify(conn)

from django.urls import path

from .citations import DossierCitationView
from .exports import DossierExportCSVView, DossierExportPDFView
from .live_events import LiveStreamTokenView, live_events_sse_view
from .overview import StatsOverviewView
from .views import (
    DossierDecideView,
    DossierDetailView,
    DossierListView,
    DossierSuperviseView,
    DossierVerifyIntegrityView,
    EvaluationLatestView,
    EvaluationListView,
    EvidenceStreamView,
    InternalClaimJobView,
    InternalCreateDossierView,
    InternalCreateEvaluationView,
    InternalJobProgressView,
    PreloadedVideosView,
    StatsSummaryView,
    VideoJobDetailView,
    VideoJobListCreateView,
)

urlpatterns = [
    path("dossiers/", DossierListView.as_view(), name="dossiers-list"),
    path("dossiers/export/csv/", DossierExportCSVView.as_view(), name="dossiers-export-csv"),
    path("dossiers/<uuid:dossier_id>/", DossierDetailView.as_view(), name="dossier-detail"),
    path("dossiers/<uuid:dossier_id>/export/pdf/", DossierExportPDFView.as_view(), name="dossier-export-pdf"),
    path("dossiers/<uuid:dossier_id>/citation/", DossierCitationView.as_view(), name="dossier-citation"),
    path("live/stream-token/", LiveStreamTokenView.as_view(), name="live-stream-token"),
    path("live/events/", live_events_sse_view, name="live-events-sse"),
    path("dossiers/<uuid:dossier_id>/decide/", DossierDecideView.as_view(), name="dossier-decide"),
    path("dossiers/<uuid:dossier_id>/supervise/", DossierSuperviseView.as_view(), name="dossier-supervise"),
    path(
        "dossiers/<uuid:dossier_id>/verify-integrity/",
        DossierVerifyIntegrityView.as_view(),
        name="dossier-verify-integrity",
    ),
    path("evidence/<uuid:item_id>/stream/", EvidenceStreamView.as_view(), name="evidence-stream"),
    path("videos/preloaded/", PreloadedVideosView.as_view(), name="videos-preloaded"),
    path("videos/jobs/", VideoJobListCreateView.as_view(), name="video-jobs-list"),
    path("videos/jobs/<uuid:job_id>/", VideoJobDetailView.as_view(), name="video-job-detail"),
    path("evaluations/", EvaluationListView.as_view(), name="evaluations-list"),
    path("evaluations/latest/", EvaluationLatestView.as_view(), name="evaluations-latest"),
    path("stats/summary/", StatsSummaryView.as_view(), name="stats-summary"),
    path("stats/overview/", StatsOverviewView.as_view(), name="stats-overview"),
    # Internal worker endpoints
    path("internal/jobs/claim/", InternalClaimJobView.as_view(), name="internal-job-claim"),
    path(
        "internal/jobs/<uuid:job_id>/progress/",
        InternalJobProgressView.as_view(),
        name="internal-job-progress",
    ),
    path("internal/dossiers/", InternalCreateDossierView.as_view(), name="internal-dossier-create"),
    path(
        "internal/evaluations/",
        InternalCreateEvaluationView.as_view(),
        name="internal-evaluation-create",
    ),
]

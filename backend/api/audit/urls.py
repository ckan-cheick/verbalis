from django.urls import path

from .views import AuditExportCSVView, AuditLogListView, AuditVerifyChainView

urlpatterns = [
    path("audit/", AuditLogListView.as_view(), name="audit-list"),
    path("audit/export/csv/", AuditExportCSVView.as_view(), name="audit-export-csv"),
    path("audit/verify/", AuditVerifyChainView.as_view(), name="audit-verify"),
]

from django.contrib import admin

from .models import Decision, Dossier, EvaluationConditionMetric, EvaluationRun, EvidenceFile, VideoJob


class EvidenceInline(admin.TabularInline):
    model = EvidenceFile
    extra = 0
    readonly_fields = ("kind", "bucket", "object_key", "size_bytes", "sha256", "object_lock_mode", "retain_until")


class DecisionInline(admin.TabularInline):
    model = Decision
    extra = 0
    readonly_fields = ("stage", "outcome", "reason_code", "reason_detail", "plate_correction", "decided_by", "created_at")


@admin.register(VideoJob)
class VideoJobAdmin(admin.ModelAdmin):
    list_display = (
        "source_filename",
        "camera",
        "condition_tag",
        "status",
        "progress_pct",
        "motorcycles_tracked",
        "infractions_detected",
        "created_at",
    )
    list_filter = ("status", "camera", "condition_tag")
    search_fields = ("source_filename",)


@admin.register(Dossier)
class DossierAdmin(admin.ModelAdmin):
    list_display = (
        "reference",
        "camera",
        "display_plate",
        "plate_match_status",
        "helmet_no_helmet_score",
        "status",
        "requires_supervision",
        "event_timestamp",
    )
    list_filter = ("status", "plate_match_status", "requires_supervision", "camera")
    search_fields = ("reference", "plate_raw_ocr", "plate_normalized", "plate_corrected")
    inlines = [EvidenceInline, DecisionInline]


@admin.register(EvidenceFile)
class EvidenceFileAdmin(admin.ModelAdmin):
    list_display = ("dossier", "kind", "size_bytes", "object_lock_mode", "retain_until")
    list_filter = ("kind", "object_lock_mode")
    search_fields = ("dossier__reference", "object_key", "sha256")


@admin.register(Decision)
class DecisionAdmin(admin.ModelAdmin):
    list_display = ("dossier", "stage", "outcome", "reason_code", "decided_by", "created_at")
    list_filter = ("stage", "outcome", "reason_code")


class ConditionInline(admin.TabularInline):
    model = EvaluationConditionMetric
    extra = 0


@admin.register(EvaluationRun)
class EvaluationRunAdmin(admin.ModelAdmin):
    list_display = ("run_label", "created_at")
    inlines = [ConditionInline]

from django.contrib.postgres.operations import UnaccentExtension
from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [
        ("dossiers", "0002_dossier_infraction_type_alter_decision_reason_code_and_more"),
    ]

    operations = [UnaccentExtension()]

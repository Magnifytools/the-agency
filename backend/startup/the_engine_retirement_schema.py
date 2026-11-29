"""Retira las columnas de The Engine: ``clients.engine_project_id``, las métricas
``clients.engine_*`` copiadas de él y ``projects.engine_project_id``.

The Engine se retiró el 28 nov 2026 (#236) y nada las lee ni las escribe. No
toca Engine v1 (``clients.engine_client_id`` / ``engine_url`` y sus tablas,
``engine_integration_v1``). Mecánica y perdón de P12: ``retirement_schema``.

Fue en dos despliegues: el primero las sacó del ORM y registró este contrato en
``schema_baseline.RETIREMENTS`` (P12 deja de exigirlas sólo si ya no están); el
segundo añadió ``MIGRATION`` al final de ``deployment_schema`` y hace el
``DROP``. Así el contenedor viejo, que sigue sirviendo durante el pre-deploy,
nunca mapea una columna borrada.
"""
from backend.startup.retirement_schema import Retirement

STEP = Retirement("the_engine_retirement_v1.json")
CONTRACT = STEP.contract
RETIRED_TABLES = STEP.tables
RETIRED_COLUMNS = STEP.columns
apply = STEP.apply
verify = STEP.verify
MIGRATION = STEP.migration

from __future__ import annotations
import logging
from typing import Literal, Optional

import base64
from datetime import date, datetime, timedelta, timezone
from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile, status
from sqlalchemy import Date, and_, cast, or_, select, func, case, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload, noload, with_loader_criteria

from backend.db.database import get_db
from backend.db.models import Project, ProjectPhase, ProjectTemplateDB, Task, TaskStatus, PhaseStatus, PhaseType, ProjectStatus, TimeEntry, User
from backend.schemas.project import (
    ProjectCreate,
    ProjectExtract,
    ProjectUpdate,
    ProjectResponse,
    ProjectListResponse,
    ProjectPhaseCreate,
    ProjectPhaseUpdate,
    ProjectPhaseResponse,
    PhaseDistributeRequest,
    PhaseDistributeResponse,
    RoadmapItemResponse,
    SpreadPreviewResponse,
    MAX_PHASE_TASKS,
    PhaseTaskSeed,
    PhaseTasksAdd,
    PhaseTasksAddResponse,
    RoadmapPlanCreate,
    RoadmapPlanResponse,
    PROJECT_TEMPLATES,
    TemplateCreate,
    TemplateUpdate,
    SaveAsTemplateInput,
    ProjectTasksResponse,
    ProjectMonthlyCycleResponse,
    ProjectClosePreview,
    ProjectCloseRequest,
    ProjectReopenPreview,
    ProjectReopenRequest,
)
from backend.schemas.pagination import PaginatedResponse
from backend.api.deps import get_current_user, require_module, require_admin
from backend.services.ai_utils import get_anthropic_client, parse_claude_json
from backend.services.hours_carryover import MonthBudget, project_month_budget
from backend.services.time_budget import effective_budgets, build_closing_status, is_recurring_project
from backend.services.task_scope import validate_client_exists
from backend.services.project_owner import validate_project_owner
from backend.services.task_review import validate_project_review
from backend.services.write_access import require_current_write
from backend.services.domain_writes import create_project as create_project_write, create_task as create_task_write
from backend.services.temporal import as_utc_instant, business_today, business_zone, utc_now_naive
from backend.services.time_entry_dates import time_entry_civil_period
from backend.services.project_cycles import collect_project_monthly_cycle
from backend.services.project_roadmap import (
    as_day, distribute_phase_tasks, phase_response, plannable_days, plannable_days_between, roadmap_owner,
    shift_phase_tasks, spread_days,
)
from backend.services.dashboard_access import has_module_read
from backend.services.project_lifecycle import (
    close_project as close_project_lifecycle,
    get_close_preview,
    get_reopen_preview,
    reopen_project as reopen_project_lifecycle,
    transition_project_status,
)
from backend.api.utils.db_helpers import safe_refresh
from backend.api.middleware.audit_log import log_audit

EXTRACT_PROMPT = """Extrae la información de esta propuesta comercial y responde SOLO con un JSON válido:
{
  "name": "nombre del proyecto/servicio (breve, máx 60 chars)",
  "description": "resumen del alcance en 2-3 frases",
  "project_type": "uno de: seo_audit | content_strategy | linkbuilding | technical_seo | local_seo | custom",
  "is_recurring": true si es retención/servicio mensual, false si es proyecto puntual,
  "budget_amount": presupuesto total del proyecto, numérico sin símbolo, o null si no aparece explícito,
  "start_date": "YYYY-MM-DD" o null,
  "target_end_date": "YYYY-MM-DD" o null,
  "client_name": "nombre de la empresa cliente",
  "pricing_model": "uno de: monthly | per_piece | hourly | project (o null si no aplica)",
  "monthly_fee": tarifa mensual recurrente, numérica sin símbolo, o null si no aparece explícita,
  "unit_price": precio por unidad numérico o null,
  "unit_label": "etiqueta de la unidad (pieza, artículo, hora, etc.) o null",
  "scope": "descripción detallada del alcance/scope del proyecto"
}
No calcules monthly_fee a partir de budget_amount ni budget_amount a partir de monthly_fee. No inventes importes.
Sin texto adicional. Solo el JSON."""

EXTRACT_TEXT_PROMPT = """Analiza este documento de contexto de proyecto y extrae la información relevante.
Responde SOLO con un JSON válido:
{
  "name": "nombre del proyecto/servicio (breve, máx 60 chars)",
  "description": "resumen del alcance en 2-3 frases",
  "project_type": "uno de: seo_audit | content_strategy | linkbuilding | technical_seo | local_seo | custom",
  "is_recurring": true si es retención/servicio mensual, false si es proyecto puntual,
  "budget_amount": importe total numérico sin símbolo o null,
  "start_date": "YYYY-MM-DD" o null,
  "target_end_date": "YYYY-MM-DD" o null,
  "client_name": "nombre de la empresa cliente o null",
  "pricing_model": "uno de: monthly | per_piece | hourly | project (o null)",
  "monthly_fee": tarifa mensual recurrente numérica sin símbolo o null si no está escrita,
  "unit_price": precio por unidad numérico o null,
  "unit_label": "etiqueta de la unidad (pieza, artículo, hora, etc.) o null",
  "scope": "descripción detallada del alcance/scope aprobado del proyecto"
}
Mantén budget_amount (presupuesto total) y monthly_fee (tarifa mensual) separados. No derives ni inventes uno desde el otro.
Sin texto adicional. Solo el JSON."""

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/projects", tags=["projects"])


def _project_load_options(*, include_tasks: bool = True):
    """Eager loading options for Project queries that need tasks/phases/client.

    Solo para fetches de UN proyecto (detalle, respuesta tras crear/editar),
    donde la respuesta incluye de verdad fases y tareas. Para listados usa
    ``_list_counts()``: cargar las tareas solo para contarlas hacía que listar
    11 proyectos materializara las 725 tareas de la tabla con su join de
    usuarios (449 ms de servidor medidos en producción).
    """
    return [
        selectinload(Project.client),
        selectinload(Project.owner),
        selectinload(Project.phases),
        selectinload(Project.tasks).selectinload(Task.assigned_user) if include_tasks else noload(Project.tasks),
        with_loader_criteria(Task, Task.retired_at.is_(None)),
    ]


async def _list_counts(db: AsyncSession, project_ids: list[int], *, include_tasks: bool = True):
    """Contadores de tareas y fases por proyecto, agregados en la base de datos.

    Devuelve ``(task_counts, phase_counts)`` donde ``task_counts[pid]`` es
    ``(total, completadas)``. Dos queries agregadas en vez de traerse las filas.
    """
    if not project_ids:
        return {}, {}

    # case() de sqlalchemy, no func.case(): func.case genera SQL inválido.
    task_counts = {}
    if include_tasks:
        task_rows = await db.execute(
            select(
                Task.project_id,
                func.count().label("total"),
                func.coalesce(
                    func.sum(case((Task.status == TaskStatus.completed, 1), else_=0)), 0
                ).label("completed"),
            )
            .where(Task.project_id.in_(project_ids), Task.retired_at.is_(None))
            .group_by(Task.project_id)
        )
        task_counts = {
            row.project_id: (int(row.total), int(row.completed)) for row in task_rows.all()
        }

    phase_rows = await db.execute(
        select(ProjectPhase.project_id, func.count().label("total"))
        .where(ProjectPhase.project_id.in_(project_ids))
        .group_by(ProjectPhase.project_id)
    )
    phase_counts = {row.project_id: int(row.total) for row in phase_rows.all()}

    return task_counts, phase_counts


def calculate_progress(tasks: list) -> int:
    """Calculate project progress based on completed tasks."""
    if not tasks:
        return 0
    completed = sum(1 for t in tasks if t.status == TaskStatus.completed)
    return int((completed / len(tasks)) * 100)


def _build_project_response(
    project: Project,
    *,
    actor: User,
    hours_used: Optional[float] = None,
    hours_used_week: Optional[float] = None,
    hours_used_month: Optional[float] = None,
    closing_status: Optional[dict] = None,
    month_budget: Optional[MonthBudget] = None,
) -> ProjectResponse:
    """Build a ProjectResponse from a Project model with eagerly loaded relationships."""
    eff_weekly, eff_monthly = effective_budgets(project)
    can_read_tasks = has_module_read(actor, "tasks")
    can_read_hours = can_read_tasks and has_module_read(actor, "timesheet")
    task_count = len(project.tasks) if can_read_tasks else None
    completed_count = (
        sum(1 for t in project.tasks if t.status == TaskStatus.completed)
        if can_read_tasks else None
    )
    return ProjectResponse(
        id=project.id,
        name=project.name,
        description=project.description,
        project_type=project.project_type,
        is_recurring=project.is_recurring,
        requires_task_review=project.requires_task_review,
        start_date=project.start_date,
        target_end_date=project.target_end_date,
        actual_end_date=project.actual_end_date,
        status=project.status.value,
        progress_percent=calculate_progress(project.tasks) if can_read_tasks else None,
        budget_hours=project.budget_hours,
        weekly_hours_budget=project.weekly_hours_budget,
        monthly_hours_budget=project.monthly_hours_budget,
        budget_amount=float(project.budget_amount) if project.budget_amount is not None else None,
        gsc_url=project.gsc_url,
        ga4_property_id=project.ga4_property_id,
        pricing_model=project.pricing_model,
        monthly_fee=float(project.monthly_fee) if project.monthly_fee is not None else None,
        unit_price=float(project.unit_price) if project.unit_price is not None else None,
        unit_label=project.unit_label,
        scope=project.scope,
        client_id=project.client_id,
        client_name=project.client.name if project.client else None,
        owner_id=project.owner_id,
        owner_name=project.owner.full_name if project.owner else None,
        phases=[phase_response(ph) for ph in (project.phases or [])],
        task_count=task_count,
        completed_task_count=completed_count,
        hours_used=hours_used if can_read_hours else None,
        hours_used_week=hours_used_week if can_read_hours else None,
        hours_used_month=hours_used_month if can_read_hours else None,
        effective_weekly_hours_budget=eff_weekly,
        effective_monthly_hours_budget=eff_monthly,
        hours_carryover=bool(project.hours_carryover),
        month_hours_budget=(
            round(month_budget.budget, 2) if month_budget and month_budget.budget is not None and can_read_hours else None
        ),
        month_hours_carried=(
            round(month_budget.carried, 2) if month_budget and month_budget.carried is not None and can_read_hours else None
        ),
        closing_status=closing_status if can_read_hours else None,
        created_at=project.created_at,
        updated_at=project.updated_at,
    )


@router.get("", response_model=PaginatedResponse[ProjectListResponse])
async def list_projects(
    client_id: Optional[int] = None,
    status_filter: Optional[str] = Query(None, alias="status"),
    owner_filter: Optional[str] = Query(None, alias="owner"),
    lifecycle: Optional[Literal["portfolio", "archive"]] = None,
    project_type: Optional[str] = None,
    is_recurring: Optional[bool] = None,
    period_from: Optional[date] = None,
    period_to: Optional[date] = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=1000),
    db: AsyncSession = Depends(get_db),
    _user=Depends(require_module("projects")),
):
    base = select(Project)
    if client_id:
        base = base.where(Project.client_id == client_id)
    if status_filter:
        base = base.where(Project.status == status_filter)
    if owner_filter == "assigned":
        base = base.where(Project.owner_id.is_not(None))
    elif owner_filter == "unassigned":
        base = base.where(Project.owner_id.is_(None))
    elif owner_filter is not None:
        if not owner_filter.isdecimal() or not 1 <= int(owner_filter) <= 2_147_483_647:
            raise HTTPException(422, "Filtro de responsable no válido")
        base = base.where(Project.owner_id == int(owner_filter))
    if lifecycle == "portfolio":
        base = base.where(Project.status.in_([
            ProjectStatus.planning, ProjectStatus.active, ProjectStatus.on_hold,
        ]))
    elif lifecycle == "archive":
        base = base.where(Project.status.in_([
            ProjectStatus.completed, ProjectStatus.cancelled,
        ]))
    if project_type:
        base = base.where(Project.project_type == project_type)

    if is_recurring is not None:
        base = base.where(Project.is_recurring.is_(is_recurring))
    if period_from and period_to and period_from > period_to:
        raise HTTPException(422, "El inicio del período debe ser anterior al final")
    # Civil dates from the caller: projects overlap the selected period. A
    # missing bound stays open, and the same filters apply to rows and count.
    if period_to:
        base = base.where(or_(Project.start_date.is_(None), cast(Project.start_date, Date) <= period_to))
    if period_from:
        base = base.where(or_(Project.target_end_date.is_(None), cast(Project.target_end_date, Date) >= period_from))

    total = (await db.execute(select(func.count()).select_from(base.subquery()))).scalar() or 0

    query = (
        # noload(), no "quitar el selectinload": `Project.tasks` y
        # `Project.phases` están declaradas `lazy="selectin"` en el modelo, así
        # que se cargan aunque no se pidan en .options(). Hay que desactivarlas
        # explícitamente. El listado solo devuelve contadores, y esos se
        # agregan en la DB (ver _list_counts).
        base.options(
            selectinload(Project.client),
            selectinload(Project.owner),
            noload(Project.tasks),
            noload(Project.phases),
        )
        .order_by(Project.created_at.desc(), Project.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    )
    result = await db.execute(query)
    projects = result.scalars().unique().all()

    can_read_tasks = has_module_read(_user, "tasks")
    task_counts, phase_counts = await _list_counts(
        db, [p.id for p in projects], include_tasks=can_read_tasks,
    )

    items = []
    for p in projects:
        task_count, completed_count = (
            task_counts.get(p.id, (0, 0)) if can_read_tasks else (None, None)
        )
        progress = None
        if can_read_tasks:
            progress = int(completed_count * 100 / task_count) if task_count else 0
        items.append(
            ProjectListResponse(
                id=p.id,
                name=p.name,
                project_type=p.project_type,
                is_recurring=p.is_recurring,
                requires_task_review=p.requires_task_review,
                start_date=p.start_date,
                target_end_date=p.target_end_date,
                status=p.status.value,
                progress_percent=progress,
                pricing_model=p.pricing_model,
                monthly_fee=float(p.monthly_fee) if p.monthly_fee is not None else None,
                client_id=p.client_id,
                client_name=p.client.name if p.client else None,
                owner_id=p.owner_id,
                owner_name=p.owner.full_name if p.owner else None,
                phase_count=phase_counts.get(p.id, 0),
                task_count=task_count,
                completed_task_count=completed_count,
            )
        )
    return PaginatedResponse(items=items, total=total, page=page, page_size=page_size)


@router.post("/extract-from-pdf", response_model=ProjectExtract)
async def extract_project_from_pdf(
    file: UploadFile = File(...),
    current_user: User = Depends(require_module("projects", write=True)),
):
    from backend.core.rate_limiter import ai_limiter
    ai_limiter.check(current_user.id, max_requests=10, window_seconds=60)
    if not file.filename or not file.filename.lower().endswith(".pdf"):
        raise HTTPException(400, "Solo se aceptan archivos PDF")
    content = await file.read()
    if len(content) > 20 * 1024 * 1024:
        raise HTTPException(400, "El archivo no puede superar 20MB")
    pdf_b64 = base64.b64encode(content).decode()
    client = get_anthropic_client()
    message = await client.messages.create(
        model="claude-sonnet-4-6",
        max_tokens=1024,
        messages=[{"role": "user", "content": [
            {"type": "document", "source": {"type": "base64", "media_type": "application/pdf", "data": pdf_b64}},
            {"type": "text", "text": EXTRACT_PROMPT},
        ]}],
    )
    try:
        data = parse_claude_json(message)
        return ProjectExtract(**data)
    except ValueError as e:
        raise HTTPException(422, str(e))
    except Exception as e:
        raise HTTPException(422, f"No se pudieron extraer los datos del PDF: {e}")


@router.post("/extract-from-text", response_model=ProjectExtract)
async def extract_project_from_text(
    file: UploadFile = File(...),
    current_user: User = Depends(require_module("projects", write=True)),
):
    from backend.core.rate_limiter import ai_limiter
    ai_limiter.check(current_user.id, max_requests=10, window_seconds=60)
    if not file.filename:
        raise HTTPException(400, "Archivo sin nombre")
    ext = file.filename.lower().rsplit(".", 1)[-1] if "." in file.filename else ""
    if ext not in ("txt", "md"):
        raise HTTPException(400, "Solo se aceptan archivos .txt o .md")
    raw = await file.read()
    if len(raw) > 1 * 1024 * 1024:
        raise HTTPException(400, "El archivo no puede superar 1MB")
    text_content = raw.decode("utf-8", errors="replace")
    client = get_anthropic_client()
    message = await client.messages.create(
        model="claude-sonnet-4-6",
        max_tokens=1024,
        messages=[{"role": "user", "content": [
            {"type": "text", "text": f"Documento:\n\n{text_content}\n\n---\n\n{EXTRACT_TEXT_PROMPT}"},
        ]}],
    )
    try:
        data = parse_claude_json(message)
        return ProjectExtract(**data)
    except ValueError as e:
        raise HTTPException(422, str(e))
    except Exception as e:
        raise HTTPException(422, f"No se pudieron extraer los datos del texto: {e}")


@router.post("", response_model=ProjectResponse, status_code=status.HTTP_201_CREATED)
async def create_project(
    body: ProjectCreate,
    db: AsyncSession = Depends(get_db),
    _user=Depends(require_module("projects", write=True)),
):
    create_data = {
        key: value for key, value in body.model_dump().items()
        if key in {
            "name", "description", "project_type", "is_recurring", "start_date",
            "requires_task_review",
            "target_end_date", "budget_hours", "weekly_hours_budget",
            "monthly_hours_budget", "hours_carryover", "budget_amount", "pricing_model", "monthly_fee",
            "unit_price", "unit_label", "scope", "client_id", "owner_id",
        }
    }
    await require_current_write(db, _user, {"projects"})
    project = await create_project_write(db, create_data)
    await db.commit()

    result = await db.execute(
        select(Project).options(*_project_load_options()).where(Project.id == project.id)
    )
    project = result.scalar_one()

    log_audit(_user.id if hasattr(_user, "id") else "-", "create", "project", project.id, details=f"name={project.name}")
    return _build_project_response(project, actor=_user)


@router.get("/templates")
async def get_project_templates(
    db: AsyncSession = Depends(get_db),
    _user=Depends(require_module("projects")),
):
    """Return available project templates from DB."""
    result = await db.execute(
        select(ProjectTemplateDB).order_by(ProjectTemplateDB.name)
    )
    templates = result.scalars().all()
    return {
        t.key: {
            "id": t.id,
            "name": t.name,
            "description": t.description,
            "phase_count": len(t.phases or []),
            "task_count": len(t.default_tasks or []),
            "pricing_model": t.pricing_model,
            "monthly_fee": float(t.monthly_fee) if t.monthly_fee is not None else None,
            "is_recurring": t.is_recurring,
        }
        for t in templates
    }


@router.get("/templates/{template_id}")
async def get_template_detail(
    template_id: int,
    db: AsyncSession = Depends(get_db),
    _user=Depends(require_module("projects")),
):
    """Return full template detail including phases and tasks."""
    result = await db.execute(
        select(ProjectTemplateDB).where(ProjectTemplateDB.id == template_id)
    )
    tpl = result.scalar_one_or_none()
    if not tpl:
        raise HTTPException(status_code=404, detail="Template not found")
    return {
        "id": tpl.id,
        "key": tpl.key,
        "name": tpl.name,
        "description": tpl.description,
        "project_type": tpl.project_type,
        "is_recurring": tpl.is_recurring,
        "phases": tpl.phases or [],
        "default_tasks": tpl.default_tasks or [],
        "pricing_model": tpl.pricing_model,
        "monthly_fee": float(tpl.monthly_fee) if tpl.monthly_fee is not None else None,
        "created_at": tpl.created_at.isoformat() if tpl.created_at else None,
    }


@router.post("/templates", status_code=status.HTTP_201_CREATED)
async def create_template(
    body: TemplateCreate,
    db: AsyncSession = Depends(get_db),
    user=Depends(require_admin),
):
    """Create a new project template."""
    import re
    key = body.key or re.sub(r"[^a-z0-9_]", "_", body.name.lower().strip())[:50]

    # Check unique key
    existing = await db.execute(select(ProjectTemplateDB).where(ProjectTemplateDB.key == key))
    if existing.scalar_one_or_none():
        raise HTTPException(status_code=409, detail=f"Template key '{key}' already exists")

    tpl = ProjectTemplateDB(
        key=key,
        name=body.name,
        description=body.description,
        project_type=body.project_type,
        is_recurring=body.is_recurring,
        phases=[p.model_dump() for p in body.phases],
        default_tasks=[t.model_dump() for t in body.default_tasks],
        pricing_model=body.pricing_model,
        monthly_fee=body.monthly_fee,
        created_by=user.id,
    )
    db.add(tpl)
    await db.commit()
    await safe_refresh(db, tpl, log_context="projects")
    return {"id": tpl.id, "key": tpl.key, "name": tpl.name}


@router.put("/templates/{template_id}")
async def update_template(
    template_id: int,
    body: TemplateUpdate,
    db: AsyncSession = Depends(get_db),
    _user=Depends(require_admin),
):
    """Update a project template."""
    result = await db.execute(select(ProjectTemplateDB).where(ProjectTemplateDB.id == template_id))
    tpl = result.scalar_one_or_none()
    if not tpl:
        raise HTTPException(status_code=404, detail="Template not found")

    update_data = body.model_dump(exclude_unset=True)
    if "phases" in update_data and update_data["phases"] is not None:
        update_data["phases"] = [p.model_dump() if hasattr(p, "model_dump") else p for p in update_data["phases"]]
    if "default_tasks" in update_data and update_data["default_tasks"] is not None:
        update_data["default_tasks"] = [t.model_dump() if hasattr(t, "model_dump") else t for t in update_data["default_tasks"]]
    for field, value in update_data.items():
        setattr(tpl, field, value)
    await db.commit()
    return {"id": tpl.id, "key": tpl.key, "name": tpl.name}


@router.delete("/templates/{template_id}", status_code=204)
async def delete_template(
    template_id: int,
    db: AsyncSession = Depends(get_db),
    _user=Depends(require_admin),
):
    """Delete a project template."""
    result = await db.execute(select(ProjectTemplateDB).where(ProjectTemplateDB.id == template_id))
    tpl = result.scalar_one_or_none()
    if not tpl:
        raise HTTPException(status_code=404, detail="Template not found")
    await db.delete(tpl)
    await db.commit()


@router.post("/{project_id}/save-as-template")
async def save_project_as_template(
    project_id: int,
    body: SaveAsTemplateInput,
    db: AsyncSession = Depends(get_db),
    user=Depends(require_admin),
):
    """Save an existing project's structure as a new template."""
    result = await db.execute(
        select(Project).options(selectinload(Project.phases), selectinload(Project.tasks))
        .where(Project.id == project_id)
    )
    project = result.scalar_one_or_none()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    import re
    name = body.name or f"Template: {project.name}"
    key = body.key or re.sub(r"[^a-z0-9_]", "_", name.lower().strip())[:50]

    # Build phases
    phases = []
    phase_id_to_idx = {}
    for idx, phase in enumerate(sorted(project.phases, key=lambda p: p.order_index)):
        days = 7  # default
        if phase.start_date and phase.due_date:
            days = max((phase.due_date - phase.start_date).days, 1)
        phases.append({"name": phase.name, "default_days": days})
        phase_id_to_idx[phase.id] = idx

    # Build tasks
    default_tasks = []
    for task in project.tasks:
        phase_idx = phase_id_to_idx.get(task.phase_id, 0)
        default_tasks.append({
            "phase": phase_idx,
            "title": task.title,
            "minutes": task.estimated_minutes or 60,
        })

    tpl = ProjectTemplateDB(
        key=key,
        name=name,
        description=body.description or f"Based on project: {project.name}",
        project_type=project.project_type,
        is_recurring=project.is_recurring,
        phases=phases,
        default_tasks=default_tasks,
        pricing_model=project.pricing_model,
        monthly_fee=project.monthly_fee,
        created_by=user.id,
    )
    db.add(tpl)
    await db.commit()
    await safe_refresh(db, tpl, log_context="projects")
    return {"id": tpl.id, "key": tpl.key, "name": tpl.name}


@router.post("/from-template", response_model=ProjectResponse, status_code=status.HTTP_201_CREATED)
async def create_project_from_template(
    client_id: int,
    template_key: str,
    start_date: Optional[datetime] = None,
    owner_id: Optional[int] = None,
    db: AsyncSession = Depends(get_db),
    _user=Depends(require_module("projects", write=True)),
):
    """Create a project from a DB template with phases and tasks pre-populated."""
    # Preserve the endpoint's validation order; the shared writer revalidates
    # immediately before mutation so non-HTTP adapters get the same invariant.
    await validate_client_exists(db, client_id)
    await validate_project_owner(db, owner_id)
    result = await db.execute(
        select(ProjectTemplateDB).where(ProjectTemplateDB.key == template_key)
    )
    tpl = result.scalar_one_or_none()
    if not tpl:
        raise HTTPException(status_code=400, detail=f"Template '{template_key}' not found")

    base_date = start_date or datetime.combine(business_today(), datetime.min.time())
    template_phases = tpl.phases or []
    template_tasks = tpl.default_tasks or []
    await require_current_write(
        db,
        _user,
        {"projects", "tasks"} if template_tasks else {"projects"},
    )

    total_days = sum(p.get("default_days", 7) for p in template_phases)

    project = await create_project_write(db, {
        "name": tpl.name,
        "project_type": tpl.project_type or tpl.key,
        "start_date": base_date,
        "target_end_date": base_date + timedelta(days=total_days),
        "client_id": client_id,
        "status": ProjectStatus.planning,
        "is_recurring": tpl.is_recurring,
        "pricing_model": tpl.pricing_model,
        "monthly_fee": tpl.monthly_fee,
        "owner_id": owner_id,
    })

    phase_map = {}
    current_date = base_date
    for idx, phase_def in enumerate(template_phases):
        phase = ProjectPhase(
            name=phase_def["name"],
            order_index=idx,
            start_date=current_date,
            due_date=current_date + timedelta(days=phase_def.get("default_days", 7)),
            project_id=project.id,
        )
        db.add(phase)
        await db.flush()
        phase_map[idx] = phase
        current_date = phase.due_date

    for task_def in template_tasks:
        phase = phase_map.get(task_def.get("phase", 0))
        await create_task_write(db, {
            "title": task_def["title"],
            "estimated_minutes": task_def.get("minutes", 60),
            "client_id": client_id,
            "project_id": project.id,
            "phase_id": phase.id if phase else None,
            "due_date": phase.due_date if phase else None,
        }, actor=_user)

    await db.commit()

    result = await db.execute(
        select(Project).options(*_project_load_options()).where(Project.id == project.id)
    )
    project = result.scalar_one()

    return _build_project_response(project, actor=_user)


@router.get("/{project_id}", response_model=ProjectResponse)
async def get_project(
    project_id: int,
    db: AsyncSession = Depends(get_db),
    _user=Depends(require_module("projects")),
):
    can_read_tasks = has_module_read(_user, "tasks")
    can_read_hours = can_read_tasks and has_module_read(_user, "timesheet")
    result = await db.execute(
        select(Project).options(*_project_load_options(include_tasks=can_read_tasks)).where(Project.id == project_id)
    )
    project = result.scalar_one_or_none()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    # Compute hours used via TimeEntry → Task → Project (all-time + current week/month)
    today = business_today()
    week_start = today - timedelta(days=today.weekday())
    month_start = today.replace(day=1)
    next_month = (month_start.replace(day=28) + timedelta(days=4)).replace(day=1)

    async def _project_minutes(start: Optional[date] = None, end: Optional[date] = None) -> float:
        q = (
            select(func.coalesce(func.sum(TimeEntry.minutes), 0))
            .join(Task, TimeEntry.task_id == Task.id)
            .where(Task.project_id == project_id, TimeEntry.minutes.isnot(None))
        )
        if start is not None and end is not None:
            q = q.where(time_entry_civil_period(start, end))
        r = await db.execute(q)
        return float(r.scalar() or 0)

    total_minutes = await _project_minutes() if can_read_hours else None
    hours_used = round(total_minutes / 60, 2) if total_minutes is not None else None
    hours_used_week = round(await _project_minutes(week_start, week_start + timedelta(days=7)) / 60, 2) if can_read_hours else None
    hours_used_month = round(await _project_minutes(month_start, next_month) / 60, 2) if can_read_hours else None

    # Closing status for puntual (non-recurring) projects with an end date
    closing_status = None
    if can_read_hours and not is_recurring_project(project):
        closing_status = build_closing_status(project, total_minutes, today)
    month_budget = None
    if can_read_hours:
        _, base_monthly = effective_budgets(project)
        month_budget = await project_month_budget(db, project, base_monthly, month_start)

    return _build_project_response(
        project,
        actor=_user,
        hours_used=hours_used,
        hours_used_week=hours_used_week,
        hours_used_month=hours_used_month,
        closing_status=closing_status,
        month_budget=month_budget,
    )


@router.get("/{project_id}/burndown")
async def project_burndown(
    project_id: int,
    db: AsyncSession = Depends(get_db),
    _user=Depends(require_module("projects")),
    _tasks_user=Depends(require_module("tasks")),
):
    """Return burndown data: completed tasks per day since project start."""
    # Verify project exists and get start date + total task count
    r = await db.execute(
        select(Project).where(Project.id == project_id)
    )
    project = r.scalar_one_or_none()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    # Get all tasks for the project
    r_tasks = await db.execute(
        select(Task.id, Task.status, Task.completed_at)
        .where(
            Task.project_id == project_id,
            or_(
                Task.retired_at.is_(None),
                and_(
                    Task.status == TaskStatus.completed,
                    Task.completed_at.is_not(None),
                ),
            ),
        )
    )
    all_tasks = r_tasks.all()
    total = len(all_tasks)
    if total == 0:
        return {"total_tasks": 0, "points": []}

    # Completed tasks grouped by date
    from collections import defaultdict
    completed_by_date: dict = defaultdict(int)
    for t in all_tasks:
        if t.status == TaskStatus.completed and t.completed_at:
            day = as_utc_instant(t.completed_at).astimezone(business_zone()).date()
            completed_by_date[day.isoformat()] += 1

    # Build cumulative series from project start
    from datetime import date, timedelta
    start = (
        project.start_date.date()
        if project.start_date and hasattr(project.start_date, "date")
        else as_utc_instant(project.created_at).astimezone(business_zone()).date()
    )
    end = business_today()

    points = []
    cumulative = 0
    current = start
    while current <= end:
        key = current.isoformat()
        cumulative += completed_by_date.get(key, 0)
        ideal_pct = min(1.0, (current - start).days / max(1, (end - start).days))
        points.append({
            "date": key,
            "completed": cumulative,
            "remaining": total - cumulative,
            "ideal": round(total * ideal_pct),
        })
        current += timedelta(days=1)
        if len(points) > 180:  # cap at 6 months
            break

    return {"total_tasks": total, "points": points}


@router.get("/{project_id}/monthly-cycle", response_model=ProjectMonthlyCycleResponse)
async def project_monthly_cycle(
    project_id: int,
    month: Optional[str] = Query(None, pattern=r"^\d{4}-\d{2}$"),
    db: AsyncSession = Depends(get_db),
    _user=Depends(require_module("projects")),
    _tasks_user=Depends(require_module("tasks")),
):
    """Return one real civil-month cycle for a recurring project."""
    try:
        cycle = await collect_project_monthly_cycle(
            db, project_id, month, include_hours=has_module_read(_user, "timesheet"),
        )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    except TypeError as exc:
        raise HTTPException(409, str(exc)) from exc
    if cycle is None:
        raise HTTPException(404, "Project not found")
    return cycle


_UPDATABLE_PROJECT_FIELDS = {
    "name", "description", "project_type", "is_recurring",
    "requires_task_review",
    "start_date", "target_end_date", "actual_end_date",
    "status", "budget_hours", "weekly_hours_budget", "monthly_hours_budget", "hours_carryover", "budget_amount",
    "gsc_url", "ga4_property_id",
    "pricing_model", "monthly_fee", "unit_price", "unit_label", "scope",
    "owner_id",
}


async def _load_project_response(db: AsyncSession, project_id: int) -> Project:
    project = (await db.execute(
        select(Project).options(*_project_load_options()).where(Project.id == project_id)
        .execution_options(populate_existing=True)
    )).scalar_one()
    return project


@router.get("/{project_id}/close-preview", response_model=ProjectClosePreview)
async def project_close_preview(
    project_id: int,
    target: str = Query(...),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_module("projects", write=True)),
    _tasks_user: User = Depends(require_module("tasks")),
):
    return await get_close_preview(db, project_id, target, current_user)


@router.post("/{project_id}/close", response_model=ProjectResponse)
async def project_close(
    project_id: int,
    body: ProjectCloseRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_module("projects", write=True)),
):
    project = await close_project_lifecycle(
        db, project_id, target=body.target,
        expected_updated_at=body.expected_updated_at,
        preview_revision=body.preview_revision, actor=current_user,
    )
    await db.commit()
    project = await _load_project_response(db, project.id)
    return _build_project_response(project, actor=current_user)


@router.get("/{project_id}/reopen-preview", response_model=ProjectReopenPreview)
async def project_reopen_preview(
    project_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_module("projects", write=True)),
    _tasks_user: User = Depends(require_module("tasks")),
):
    return await get_reopen_preview(db, project_id, current_user)


@router.post("/{project_id}/reopen", response_model=ProjectResponse)
async def project_reopen(
    project_id: int,
    body: ProjectReopenRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_module("projects", write=True)),
):
    project = await reopen_project_lifecycle(
        db, project_id, expected_updated_at=body.expected_updated_at,
        preview_revision=body.preview_revision, actor=current_user,
    )
    await db.commit()
    project = await _load_project_response(db, project.id)
    return _build_project_response(project, actor=current_user)


@router.put("/{project_id}", response_model=ProjectResponse)
async def update_project(
    project_id: int,
    body: ProjectUpdate,
    db: AsyncSession = Depends(get_db),
    _user=Depends(require_module("projects", write=True)),
):
    update_data = body.model_dump(exclude_unset=True)
    if "status" in update_data and update_data["status"] is not None:
        project = await transition_project_status(db, project_id, update_data["status"], _user)
        update_data.pop("status")
    else:
        result = await db.execute(
            select(Project).options(*_project_load_options()).where(Project.id == project_id).with_for_update()
        )
        project = result.scalar_one_or_none()
        if not project:
            raise HTTPException(status_code=404, detail="Project not found")
        await require_current_write(db, _user, {"projects"})

    await validate_project_review(db, update_data, existing=project)
    if "owner_id" in update_data and update_data["owner_id"] != project.owner_id:
        await validate_project_owner(db, update_data["owner_id"])
    for field, value in update_data.items():
        if field not in _UPDATABLE_PROJECT_FIELDS:
            continue
        setattr(project, field, value)

    # Progress is derived from current tasks when reading, never an editable snapshot.

    await db.commit()
    project = await _load_project_response(db, project.id)

    return _build_project_response(project, actor=_user)


@router.delete("/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_project(
    project_id: int,
    db: AsyncSession = Depends(get_db),
    _user=Depends(require_module("projects", write=True)),
):
    # Recurrence reconciliation takes the same lock before touching templates.
    # Acquiring it as our first statement prevents a late orphan occurrence.
    await db.execute(text("SELECT pg_advisory_xact_lock(76241317)"))
    result = await db.execute(
        select(Project).where(Project.id == project_id)
        .with_for_update(key_share=True).execution_options(populate_existing=True)
    )
    project = result.scalar_one_or_none()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    # Unlink tasks from project (don't delete them). Recurring templates must
    # stop first: once project_id is NULL the generator can no longer use the
    # deleted project's status as an eligibility guard.
    tasks = list((await db.execute(
        select(Task).where(Task.project_id == project_id).order_by(Task.id)
        .with_for_update().execution_options(populate_existing=True)
    )).scalars())
    paused_at = utc_now_naive()
    for task in tasks:
        if task.is_recurring and task.recurrence_paused_at is None:
            task.recurrence_paused_at = paused_at
        task.project_id = None
        task.phase_id = None

    try:
        await db.delete(project)
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(
            status_code=409,
            detail="El proyecto cambió mientras se eliminaba. Revisa sus tareas y vuelve a intentarlo.",
        )
    log_audit(_user.id if hasattr(_user, "id") else "-", "delete", "project", project_id)


# --- Phase endpoints ---
# Iniciativas e hitos (hoja de ruta). Ver ``services/project_roadmap.py``.

async def _load_phase(db: AsyncSession, phase_id: int, *, lock: bool = False) -> ProjectPhase:
    query = select(ProjectPhase).where(ProjectPhase.id == phase_id).execution_options(populate_existing=True)
    if lock:
        query = query.with_for_update(of=ProjectPhase)
    phase = (await db.execute(query)).scalar_one_or_none()
    if not phase:
        raise HTTPException(status_code=404, detail="Phase not found")
    return phase


async def _phase_with_owner(db: AsyncSession, phase_id: int) -> ProjectPhase:
    return (await db.execute(
        select(ProjectPhase).where(ProjectPhase.id == phase_id)
        .options(selectinload(ProjectPhase.owner))
        .execution_options(populate_existing=True)
    )).scalar_one()


@router.get("/phases/calendar", response_model=list[RoadmapItemResponse])
async def roadmap_calendar(
    date_from: date = Query(...),
    date_to: date = Query(...),
    assigned_to: Optional[int] = Query(None, description="Sólo lo de esta persona"),
    db: AsyncSession = Depends(get_db),
    _user=Depends(require_module("projects")),
):
    """Iniciativas e hitos de todos los proyectos vivos que tocan el tramo
    (para la Semana de Tareas). Sólo los que tienen fechas y ``show_in_week``.

    Con ``assigned_to`` (el filtro de persona de Tareas): las que lleva esa
    persona (responsable de la iniciativa o, sin él, del proyecto) o en las que
    tiene alguna tarea abierta."""
    if date_to < date_from:
        raise HTTPException(422, "El final del tramo va antes del inicio")
    if (date_to - date_from).days > 92:
        raise HTTPException(422, "Pide como mucho tres meses")
    starts = func.coalesce(ProjectPhase.start_date, ProjectPhase.due_date)
    rows = (await db.execute(
        select(ProjectPhase, Project)
        .join(Project, Project.id == ProjectPhase.project_id)
        .where(
            ProjectPhase.show_in_week.is_(True),
            ProjectPhase.due_date.isnot(None),
            cast(starts, Date) <= date_to,
            cast(ProjectPhase.due_date, Date) >= date_from,
            Project.status.in_([ProjectStatus.planning, ProjectStatus.active, ProjectStatus.on_hold]),
            *([or_(
                ProjectPhase.owner_id == assigned_to,
                and_(ProjectPhase.owner_id.is_(None), Project.owner_id == assigned_to),
                select(Task.id).where(
                    Task.phase_id == ProjectPhase.id,
                    Task.assigned_to == assigned_to,
                    Task.retired_at.is_(None),
                    Task.status != TaskStatus.completed,
                ).exists(),
            )] if assigned_to is not None else []),
        )
        .options(noload(ProjectPhase.tasks), noload(ProjectPhase.project), selectinload(ProjectPhase.owner),
                 noload(Project.tasks), noload(Project.phases), selectinload(Project.client), noload(Project.owner))
        .order_by(cast(starts, Date), ProjectPhase.project_id, ProjectPhase.order_index, ProjectPhase.id)
    )).all()
    phase_ids = [phase.id for phase, _ in rows]
    counts: dict[int, tuple[int, int]] = {}
    if phase_ids:
        for row in (await db.execute(
            select(
                Task.phase_id,
                func.count().label("total"),
                func.count().filter(Task.status != TaskStatus.completed).label("open"),
            )
            .where(Task.phase_id.in_(phase_ids), Task.retired_at.is_(None), Task.is_recurring.is_(False))
            .group_by(Task.phase_id)
        )).all():
            counts[row.phase_id] = (int(row.open), int(row.total))
    items = []
    for phase, project in rows:
        open_tasks, total = counts.get(phase.id, (0, 0))
        due = as_day(phase.due_date)
        items.append(RoadmapItemResponse(
            id=phase.id,
            name=phase.name,
            phase_type=phase.phase_type.value if phase.phase_type else "standard",
            status=phase.status.value,
            color=phase.color,
            start_date=as_day(phase.start_date or phase.due_date),
            due_date=due,
            project_id=project.id,
            project_name=project.name,
            client_id=project.client_id,
            client_name=project.client.name if project.client else None,
            owner_id=phase.owner_id,
            owner_name=phase.owner.full_name if phase.owner else None,
            open_tasks=open_tasks,
            total_tasks=total,
        ))
    return items


async def _project_row(db: AsyncSession, project_id: int):
    # Sólo las columnas: sin cargar (ni vaciar) las relaciones del proyecto.
    project = (await db.execute(
        select(Project.id, Project.client_id, Project.owner_id).where(Project.id == project_id)
    )).one_or_none()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return project


async def _add_phase_tasks(
    db: AsyncSession, phase: ProjectPhase, project, seeds: list[PhaseTaskSeed], *,
    distribute: bool, actor: User,
) -> tuple[int, int, list[date]]:
    """Crea ``seeds`` en la fase (sin commit). Con ``distribute`` (y no siendo
    un hito) las reparte por los días laborables que le quedan desde hoy.
    Responsable por defecto: el de la fase o, sin él, el del proyecto."""
    if not seeds:
        return 0, 0, []
    days: list[date] = []
    if distribute and phase.phase_type != PhaseType.milestone:
        owner = await roadmap_owner(db, phase.owner_id, project.id)
        days = spread_days(await plannable_days(db, phase, owner), len(seeds))
    default_owner = phase.owner_id if phase.owner_id is not None else project.owner_id
    for index, seed in enumerate(seeds):
        data = {
            "title": seed.title,
            "project_id": project.id,
            "phase_id": phase.id,
            "client_id": project.client_id,
            "assigned_to": seed.assigned_to if seed.assigned_to is not None else default_owner,
        }
        if seed.estimated_minutes is not None:
            data["estimated_minutes"] = seed.estimated_minutes
        if days:
            data["scheduled_date"] = days[index]
        await create_task_write(db, data, actor=actor)
    return len(seeds), len(days), days


async def _create_phase_with_tasks(
    db: AsyncSession, project, body: ProjectPhaseCreate, *, order_index: int, actor: User,
) -> tuple[ProjectPhase, int, int]:
    """Una fase y sus tareas, sin commit (lo hace quien llama: todo o nada)."""
    await validate_project_owner(db, body.owner_id)
    seeds = body.task_seeds()
    if seeds and body.distribute_tasks and body.phase_type != "milestone" and body.due_date is None:
        raise HTTPException(422, f"«{body.name}»: pon fecha de fin para repartir las tareas")
    phase = ProjectPhase(
        name=body.name,
        description=body.description,
        order_index=order_index,
        phase_type=PhaseType(body.phase_type),
        start_date=body.start_date,
        due_date=body.due_date,
        color=body.color,
        owner_id=body.owner_id,
        show_in_week=body.show_in_week,
        project_id=project.id,
    )
    db.add(phase)
    await db.flush()
    created, scheduled, _ = await _add_phase_tasks(
        db, phase, project, seeds, distribute=body.distribute_tasks, actor=actor,
    )
    return phase, created, scheduled


async def _next_order_index(db: AsyncSession, project_id: int) -> int:
    return (await db.scalar(
        select(func.coalesce(func.max(ProjectPhase.order_index) + 1, 0)).where(ProjectPhase.project_id == project_id)
    )) or 0


@router.post("/{project_id}/phases", response_model=ProjectPhaseResponse, status_code=status.HTTP_201_CREATED)
async def create_phase(
    project_id: int,
    body: ProjectPhaseCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_module("projects", write=True)),
):
    """Crea una iniciativa o hito y, si se piden, sus tareas (repartidas por
    los días laborables que dura). Todo o nada, en una transacción."""
    project = await _project_row(db, project_id)
    if body.task_seeds():
        # Antes de escribir nada: crear tareas pide escritura en tareas.
        await require_current_write(db, current_user, {"tasks"})
    order_index = body.order_index if body.order_index is not None else await _next_order_index(db, project_id)
    try:
        phase, created, scheduled = await _create_phase_with_tasks(
            db, project, body, order_index=order_index, actor=current_user,
        )
    except Exception:
        await db.rollback()
        raise
    await db.commit()
    log_audit(current_user.id, "create", "project_phase", phase.id,
              details=f"project={project_id} type={body.phase_type} tasks={created}")
    return phase_response(await _phase_with_owner(db, phase.id),
                          tasks_created=created, tasks_scheduled=scheduled)


@router.post("/{project_id}/phases/plan", response_model=RoadmapPlanResponse, status_code=status.HTTP_201_CREATED)
async def create_roadmap_plan(
    project_id: int,
    body: RoadmapPlanCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_module("projects", write=True)),
):
    """"Pegar plan": varias iniciativas e hitos con sus tareas de una vez.
    El texto se interpreta en el navegador (con vista previa); aquí llega ya
    estructurado y se valida como si se creara cada una. Todo o nada."""
    project = await _project_row(db, project_id)
    if any(p.task_seeds() for p in body.phases):
        await require_current_write(db, current_user, {"tasks"})
    order_index = await _next_order_index(db, project_id)
    created_ids: list[int] = []
    tasks_created = tasks_scheduled = 0
    try:
        for offset, item in enumerate(body.phases):
            phase, created, scheduled = await _create_phase_with_tasks(
                db, project, item, order_index=order_index + offset, actor=current_user,
            )
            created_ids.append(phase.id)
            tasks_created += created
            tasks_scheduled += scheduled
    except Exception:
        await db.rollback()
        raise
    await db.commit()
    log_audit(current_user.id, "create", "project_phase_plan", project_id,
              details=f"phases={len(created_ids)} tasks={tasks_created}")
    return RoadmapPlanResponse(
        phases=[phase_response(await _phase_with_owner(db, pid)) for pid in created_ids],
        tasks_created=tasks_created,
        tasks_scheduled=tasks_scheduled,
    )


@router.post("/phases/{phase_id}/tasks", response_model=PhaseTasksAddResponse, status_code=status.HTTP_201_CREATED)
async def add_phase_tasks(
    phase_id: int,
    body: PhaseTasksAdd,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_module("projects", write=True)),
):
    """Tareas nuevas (una por línea) para una iniciativa que ya existe; con
    ``distribute``, repartidas por los días laborables que le quedan."""
    phase = await _load_phase(db, phase_id, lock=True)
    project = await _project_row(db, phase.project_id)
    await require_current_write(db, current_user, {"tasks"})
    try:
        created, scheduled, days = await _add_phase_tasks(
            db, phase, project, body.tasks, distribute=body.distribute, actor=current_user,
        )
    except Exception:
        await db.rollback()
        raise
    await db.commit()
    log_audit(current_user.id, "add_tasks", "project_phase", phase_id, details=f"tasks={created}")
    return PhaseTasksAddResponse(
        phase_id=phase_id, created=created, scheduled=scheduled,
        first_day=days[0] if days else None, last_day=days[-1] if days else None,
    )


@router.put("/phases/{phase_id}", response_model=ProjectPhaseResponse)
async def update_phase(
    phase_id: int,
    body: ProjectPhaseUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_module("projects", write=True)),
):
    phase = await _load_phase(db, phase_id, lock=True)

    was_completed_before = phase.completed_at is not None
    update_data = body.model_dump(exclude_unset=True)
    move_tasks = update_data.pop("move_tasks", True)
    old_start = as_day(phase.start_date) if phase.start_date else None
    old_due = as_day(phase.due_date) if phase.due_date else None
    if "owner_id" in update_data:
        await validate_project_owner(db, update_data["owner_id"])
    for field in ("name", "phase_type", "show_in_week"):
        if field in update_data and update_data[field] is None:
            raise HTTPException(422, f"El campo {field} no puede quedar vacío")
    # Fechas finales antes de tocar nada (un 422 no deja la fase a medias).
    new_type = PhaseType(update_data["phase_type"]) if "phase_type" in update_data else phase.phase_type
    new_start = update_data.get("start_date", phase.start_date)
    new_due = update_data.get("due_date", phase.due_date)
    if new_type == PhaseType.milestone:
        # Un hito es un solo día: si llega sólo una fecha, manda la que cambia.
        day = update_data.get("due_date") or update_data.get("start_date") or new_due or new_start
        new_start = new_due = day
    if new_start and new_due and as_day(new_due) < as_day(new_start):
        raise HTTPException(422, "La fecha de fin no puede ser anterior a la de inicio")
    update_data.pop("start_date", None)
    update_data.pop("due_date", None)
    phase.start_date, phase.due_date = new_start, new_due
    for field, value in update_data.items():
        if field == "status" and value:
            value = PhaseStatus(value)
            if value == PhaseStatus.completed and not phase.completed_at:
                phase.completed_at = datetime.now(timezone.utc).replace(tzinfo=None)
            elif value != PhaseStatus.completed:
                phase.completed_at = None
        if field == "phase_type":
            value = PhaseType(value)
        setattr(phase, field, value)

    moved = 0
    dates_changed = (
        (as_day(phase.start_date) if phase.start_date else None, as_day(phase.due_date) if phase.due_date else None)
        != (old_start, old_due)
    )
    if move_tasks and dates_changed:
        # Mover tareas cambia su día planificado: pide escritura en tareas.
        await require_current_write(db, current_user, {"tasks"})
        moved = await shift_phase_tasks(db, phase, old_start=old_start, old_due=old_due, actor=current_user)

    await db.commit()
    await safe_refresh(db, phase, log_context="projects")


    # Notify project members when phase is newly completed
    if phase.completed_at and not was_completed_before:
        try:
            from backend.services.notification_service import create_notification, PHASE_COMPLETED
            proj_result = await db.execute(select(Project).where(Project.id == phase.project_id))
            project = proj_result.scalar_one_or_none()
            if project:
                user_ids: set[int] = set()
                task_result = await db.execute(
                    select(Task).where(
                        Task.project_id == project.id,
                        Task.retired_at.is_(None),
                        Task.assigned_to.isnot(None),
                    )
                )
                for t in task_result.scalars().all():
                    if t.assigned_to:
                        user_ids.add(t.assigned_to)
                for uid in user_ids:
                    await create_notification(
                        db,
                        user_id=uid,
                        type=PHASE_COMPLETED,
                        title=f"Fase completada: {phase.name}",
                        message=f"La fase '{phase.name}' del proyecto '{project.name}' se ha completado",
                        link_url=f"/projects/{project.id}",
                        entity_type="project",
                        entity_id=project.id,
                    )
                if user_ids:
                    await db.commit()
        except Exception as e:
            logger.debug("Phase completion notification failed (never break phase update): %s", e)
            pass  # Notification failure should never break phase update

    return phase_response(await _phase_with_owner(db, phase_id), tasks_moved=moved)


@router.get("/{project_id}/phases/spread-preview", response_model=SpreadPreviewResponse)
async def phase_spread_preview(
    project_id: int,
    count: int = Query(..., ge=1, le=MAX_PHASE_TASKS),
    due_date: date = Query(...),
    start_date: Optional[date] = Query(None),
    owner_id: Optional[int] = Query(None),
    db: AsyncSession = Depends(get_db),
    _user=Depends(require_module("projects")),
):
    """Días del reparto antes de crear: el mismo cálculo (festivos del
    responsable incluidos) que ``create_phase``. Sin escritura."""
    if not await db.scalar(select(Project.id).where(Project.id == project_id)):
        raise HTTPException(status_code=404, detail="Project not found")
    owner = await roadmap_owner(db, owner_id, project_id)
    try:
        days = await plannable_days_between(db, start_date, due_date, owner)
    except HTTPException as exc:
        return SpreadPreviewResponse(problem=str(exc.detail))
    return SpreadPreviewResponse(days=spread_days(days, count))


@router.post("/phases/{phase_id}/distribute", response_model=PhaseDistributeResponse)
async def distribute_phase(
    phase_id: int,
    body: PhaseDistributeRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_module("projects", write=True)),
):
    """Reparte las tareas abiertas de la iniciativa por sus días laborables
    que quedan (desde hoy). Cambia el día planificado: pide escritura en tareas."""
    phase = await _load_phase(db, phase_id, lock=True)
    if phase.phase_type == PhaseType.milestone:
        raise HTTPException(422, "Un hito es un solo día: sus tareas no se reparten")
    count, first, last = await distribute_phase_tasks(
        db, phase, actor=current_user, include_scheduled=body.include_scheduled,
    )
    await db.commit()
    log_audit(current_user.id, "distribute", "project_phase", phase_id, details=f"tasks={count}")
    return PhaseDistributeResponse(phase_id=phase_id, scheduled=count, first_day=first, last_day=last)


@router.delete("/phases/{phase_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_phase(
    phase_id: int,
    db: AsyncSession = Depends(get_db),
    _user=Depends(require_module("projects", write=True)),
):
    result = await db.execute(select(ProjectPhase).where(ProjectPhase.id == phase_id))
    phase = result.scalar_one_or_none()
    if not phase:
        raise HTTPException(status_code=404, detail="Phase not found")

    # Unlink tasks from phase
    for task in phase.tasks:
        task.phase_id = None

    await db.delete(phase)
    await db.commit()


@router.get("/{project_id}/tasks", response_model=ProjectTasksResponse)
async def get_project_tasks(
    project_id: int,
    db: AsyncSession = Depends(get_db),
    _user=Depends(require_module("projects")),
    _tasks_user=Depends(require_module("tasks")),
):
    """Get all tasks for a project, grouped by phase."""
    result = await db.execute(
        select(Project).options(*_project_load_options()).where(Project.id == project_id)
    )
    project = result.scalar_one_or_none()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    # Group tasks by phase
    tasks_by_phase = {}
    unassigned = []

    for task in project.tasks:
        task_data = {
            "id": task.id,
            "title": task.title,
            "status": task.status.value,
            "priority": task.priority.value if task.priority else "medium",
            "start_date": task.start_date,
            "due_date": task.due_date,
            "scheduled_date": task.scheduled_date,
            "estimated_minutes": task.estimated_minutes,
            "assigned_to": task.assigned_to,
            "assigned_user_name": task.assigned_user.full_name if task.assigned_user else None,
            "waiting_for": task.waiting_for,
            "follow_up_date": task.follow_up_date,
            "is_recurring": task.is_recurring,
        }
        if task.phase_id:
            if task.phase_id not in tasks_by_phase:
                tasks_by_phase[task.phase_id] = []
            tasks_by_phase[task.phase_id].append(task_data)
        else:
            unassigned.append(task_data)

    phases_with_tasks = []
    for phase in project.phases:
        phases_with_tasks.append({
            "phase": {
                "id": phase.id,
                "name": phase.name,
                "order_index": phase.order_index,
                "status": phase.status.value,
                "phase_type": phase.phase_type.value if phase.phase_type else "standard",
                "start_date": phase.start_date,
                "due_date": phase.due_date,
                "description": phase.description,
                "color": phase.color,
                "owner_id": phase.owner_id,
                "owner_name": phase.owner.full_name if phase.__dict__.get("owner") is not None else None,
                "show_in_week": phase.show_in_week if phase.show_in_week is not None else True,
            },
            "tasks": tasks_by_phase.get(phase.id, []),
        })

    return {
        "project_id": project_id,
        "project_name": project.name,
        "phases": phases_with_tasks,
        "unassigned_tasks": unassigned,
    }

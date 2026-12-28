import { lazy, Suspense } from "react"
import { useAuth } from "@/context/auth-context"
import { AppLayout } from "@/components/layout/app-layout"
import { HiddenModuleGate } from "@/components/layout/hidden-module-gate"

const ClientPortalPage = lazy(() => import("@/pages/client-portal-page"))

/** La app del equipo o, con el acceso limitado a unos clientes, sólo su vista: ninguna
 *  ruta de la app llega a montarse (y el servidor las cierra igual). */
export function AppShell() {
  const { user } = useAuth()
  if (user?.client_limited) return <Suspense fallback={null}><ClientPortalPage /></Suspense>
  return <HiddenModuleGate><AppLayout /></HiddenModuleGate>
}

# Solicitud de acceso a las APIs de Google Business Profile

Borrador para enviarlo a mano (lo envía David; desde aquí no se envía nada).

## Requisitos (según la documentación de Google, dic 2026)

- Una ficha de Google Business **verificada y activa desde hace más de 60 días**,
  propia o de un cliente que gestionamos (p. ej. Cigarral de Caravantes).
- Una web que represente al negocio, y el **email del formulario con el mismo
  dominio que la web** (magnify.ing → usar una dirección @magnify.ing).
- El **número de proyecto** de Google Cloud (no el ID): proyecto `agency-492805`
  → Panel → tarjeta «Información del proyecto» → «Número de proyecto».
- Formulario: «GBP API contact form» → opción **«Application for Basic API Access»**.
  Google revisa en hasta 14 días. El acceso se da al proyecto entero.
- Si después de activar las APIs la cuota sale a 0 es que aún no hay acceso:
  **no** pedir aumento de cuota, sino esta solicitud.

Fuentes: <https://developers.google.com/my-business/content/prereqs>,
<https://developers.google.com/my-business/content/faq>.

## Respuestas propuestas para el formulario

- **Company name**: Magnify
- **Company website**: https://magnify.ing
- **Contact email**: (dirección @magnify.ing de quien envía)
- **Google Cloud project number**: (copiar del panel de `agency-492805`)
- **Business Profile que gestionamos**: (nombre y dirección de la ficha del
  cliente con más de 60 días, p. ej. la de Cigarral de Caravantes)
- **Use case / description** (en inglés):

  > Magnify is an SEO agency. Our internal tool, The Agency
  > (https://agency.magnifytools.com), builds monthly performance reports for
  > the local businesses we manage. We need read-only access to the Business
  > Profile Performance API (daily metrics: calls, direction requests, website
  > clicks, searches and search keywords) and the Account Management /
  > Business Information APIs (to list the locations our team manages) for
  > the profiles our clients have given us manager access to. Data is shown
  > only to our team and in the client's own monthly report; we do not edit
  > profiles, post content or reply to reviews, and we do not share the data
  > with third parties. Expected volume: a few dozen locations, one daily sync
  > per location.

## Historial

- 6 dic 2026: enviada con la cuenta proyectos.seo@sietepar.com, ficha «Cigarral De
  Caravantes», web `https://magnify.ing` → caso 9-7495000042123.
- 8 dic 2026: **rechazada**: la web del formulario tiene que ser EXACTAMENTE la que
  muestra la ficha. Reenviada el mismo día con la misma cuenta y ficha y web
  `http://www.cigarraldecaravantes.com/` (tal cual en el editor de la ficha) →
  caso 8-4477000041428 (7–10 días laborables). Google pide no abrir más casos
  para el mismo proyecto. La respuesta llega al correo de proyectos.seo@sietepar.com
  (no es Gmail; David la lee fuera).
- 10 dic 2026: **aprobada** (caso 8-4477000041428, proyecto 727678083584, cuota de
  300 peticiones/min). Activadas el mismo día en `agency-492805` las tres APIs (My
  Business Account Management, My Business Business Information y Business Profile
  Performance) y comprobada la cuota. Integración construida en la PR
  `feat/google-business` (ver «Google Business Profile» en `CLAUDE.md`).

## Después de la aprobación

1. ~~Activar en el proyecto las tres APIs~~ (hecho el 10 dic 2026).
2. Añadir el permiso `https://www.googleapis.com/auth/business.manage` a la
   pantalla de consentimiento («Acceso a los datos»). Es un permiso sensible:
   actualiza la solicitud de verificación de OAuth. `/privacidad` y `/acerca` ya lo
   cuentan en la PR. Pendiente: hacerlo al desplegar, con el visto bueno de David.
3. Conectar la cuenta que gestiona las fichas en Ajustes → **Google Business
   Profile** (es una conexión aparte de Search Console).
4. Enlazar la ficha en Ajustes de cada cliente («Ficha de Google Business»):
   Cigarral de Caravantes tiene dos (hotel y restaurante).

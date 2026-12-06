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

## Después de la aprobación (para la fase 2)

1. Activar en el proyecto: Business Profile Performance API, My Business Account
   Management API y My Business Business Information API.
2. Añadir el permiso `https://www.googleapis.com/auth/business.manage` a la
   pantalla de consentimiento. Es un permiso sensible: actualiza la solicitud de
   verificación de OAuth y hay que contarlo en `/privacidad` y `/acerca` en el
   mismo PR (regla del proyecto).
3. Reconectar la cuenta de Google que gestiona las fichas (Ajustes → Search Console).
4. Construir: elegir la ficha en Ajustes del cliente, job diario de métricas de
   la ficha y su bloque en la pestaña Métricas y en el informe mensual local.

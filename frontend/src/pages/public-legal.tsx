import type { ReactNode } from "react"
import { Link } from "react-router-dom"

/**
 * Páginas públicas sin login (/acerca y /privacidad) para la verificación de
 * Google OAuth: Google exige una página de inicio que describa la app y una
 * política que explique qué datos de Google lee y qué hace con ellos.
 * No se indexan (meta aquí + X-Robots-Tag en backend/main.py).
 *
 * Lo que cuentan debe coincidir con el código: gsc_service, gsc_detail_service,
 * ga4_service, google_calendar_service, calendar_blocks_sync, gsc_live y ga4_live (consultas en vivo
 * desde el MCP y para el informe SEO local), services/local_report y sus rutas. Si cambia qué se guarda o
 * adónde va, se cambia aquí.
 */

const CONTACT = "david@magnify.ing"
const UPDATED = "10 de diciembre de 2026"

function LegalLayout({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <title>{`${title} · The Agency`}</title>
      <meta name="robots" content="noindex, nofollow, noarchive" />
      <header className="border-b border-border">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-4 px-4 py-4">
          <Link to="/acerca" className="text-lg font-bold tracking-tight">
            The Agency<span className="text-brand">.</span>
          </Link>
          <nav className="flex gap-4 text-sm text-muted-foreground">
            <Link to="/acerca" className="hover:text-foreground">Qué es</Link>
            <Link to="/privacidad" className="hover:text-foreground">Privacidad</Link>
            <Link to="/login" className="hover:text-foreground">Entrar</Link>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-3xl space-y-6 px-4 py-10 text-sm leading-relaxed [&_h2]:mt-8 [&_h2]:text-base [&_h2]:font-semibold [&_h3]:mt-4 [&_h3]:font-semibold [&_li]:ml-5 [&_li]:list-disc [&_a]:underline">
        {children}
      </main>
      <footer className="border-t border-border">
        <p className="mx-auto max-w-3xl px-4 py-6 text-xs text-muted-foreground">
          The Agency es una herramienta de <a href="https://magnify.ing" className="underline">Magnify</a>. Contacto: <a href={`mailto:${CONTACT}`} className="underline">{CONTACT}</a>
        </p>
      </footer>
    </div>
  )
}

export function AboutPage() {
  return (
    <LegalLayout title="Qué es The Agency">
      <h1 className="text-2xl font-bold">The Agency</h1>
      <p>
        The Agency (agency.magnifytools.com) es la herramienta con la que Magnify, consultora de SEO,
        gestiona su trabajo: clientes, proyectos, tareas, tiempo dedicado y los resúmenes que envía a
        cada cliente. La usan el equipo de Magnify y los colaboradores y clientes a los que invitamos;
        no hay registro abierto.
      </p>

      <h2>Qué hace con Google</h2>
      <ul>
        <li>
          <strong>Search Console</strong> (sólo lectura): importa cada día los clics, impresiones y posición
          media de las webs de nuestros clientes, y el detalle por búsqueda y página de los últimos 120 días
          (más un total mensual por búsqueda de hasta 16 meses), para seguir su tráfico y añadir un bloque de cifras al resumen mensual que reciben.
          Además, el equipo puede consultar Search Console en el momento desde su asistente Claude, sin que se guarde nada,
          y prepara con esas consultas el informe mensual SEO local de los clientes que lo tienen.
        </li>
        <li>
          <strong>Google Analytics</strong> (sólo lectura): importa cada día las visitas, las conversiones
          (eventos clave), la parte de las visitas que llega desde asistentes de IA y los leads por página de
          entrada y canal, con el mismo fin. Como con Search Console, el equipo puede consultarlo en el momento
          desde su asistente Claude y para el informe mensual SEO local.
        </li>
        <li>
          <strong>Google Business Profile</strong> (sólo lectura): importa cada día las vistas de la ficha de
          Google de nuestros clientes, las llamadas, las peticiones de cómo llegar, los clics a su web y, cada
          mes, las búsquedas con las que se vio la ficha, para enseñarlas en su ficha y en su resumen mensual.
        </li>
        <li>
          <strong>Google Calendar</strong> (sólo lectura, opcional y personal): cada persona puede conectar
          su calendario para ver su próxima reunión y sus reuniones junto a sus bloques de trabajo en Mi agenda.
        </li>
        <li>
          <strong>Calendario «The Agency»</strong> (opcional y personal): quien lo active publica sus bloques
          de trabajo en un calendario aparte que la app crea en su cuenta, y puede moverlos o borrarlos desde
          Google.
        </li>
      </ul>
      <p>
        The Agency sólo escribe en Google en ese calendario «The Agency», y sólo si la persona lo activa:
        nunca modifica ni borra nada en sus otros calendarios ni en Search Console, Analytics o las fichas de
        Google Business. Aparte de eso,
        lo único que pide a Google es retirar su propio acceso cuando se desconecta una cuenta.
      </p>
      <p>
        Detalle completo en la <Link to="/privacidad">política de privacidad</Link>.
      </p>

      <h2 lang="en">In English</h2>
      <div lang="en" className="space-y-3">
        <p>
          The Agency is the operations tool of Magnify, an SEO consultancy. It is used by our team and by
          collaborators and clients we invite; there is no public sign-up. It reads Google Search Console
          (including per-query and per-page detail for the last 120 days and monthly per-query totals for
          up to 16 months) and Google Analytics data (including daily lead events per landing page and
          channel) (read-only) for our clients' websites to track their traffic and to add
          a block of figures to the monthly report each client receives. It also reads (read-only) our clients'
          Google Business Profile figures: daily profile views, calls, direction requests and website clicks,
          and the monthly search keywords the profile was seen for. Our team can also query Search
          Console and Google Analytics on demand from their Claude assistant (those answers are not stored) and
          prepares a monthly local SEO report for the clients who have one. Each user may optionally connect
          their own Google Calendar (read-only) to see their next meeting and their meetings next to their work blocks,
          and may choose to publish their work blocks to a separate "The Agency" calendar that the app creates in
          their account. That calendar is the only thing the app ever writes to in Google; it never changes or
          deletes anything in other calendars, Search Console, Analytics or Business Profiles. Otherwise, the only request it makes
          is to revoke its own access when an account is disconnected. See the <Link to="/privacidad">privacy policy</Link>.
        </p>
      </div>
    </LegalLayout>
  )
}

export function PrivacyPage() {
  return (
    <LegalLayout title="Privacidad">
      <h1 className="text-2xl font-bold">Política de privacidad de The Agency</h1>
      <p className="text-muted-foreground">Actualizada el {UPDATED}.</p>
      <p>
        Esta política cubre la aplicación The Agency (agency.magnifytools.com) de Magnify. Para el resto de
        servicios de Magnify rige la <a href="https://magnify.ing/politica-privacidad/">política general</a>.
        Responsable y contacto: Magnify, <a href={`mailto:${CONTACT}`}>{CONTACT}</a>.
      </p>

      <h2>Datos de Google que usamos</h2>
      <h3>Google Search Console (permiso webmasters.readonly)</h3>
      <p>
        Un administrador conecta una cuenta de Google con acceso a las webs de nuestros clientes. Guardamos
        el email de esa cuenta y su token de acceso cifrado. De cada web guardamos un total por día: clics,
        impresiones y posición media. Además, durante 120 días, guardamos esas mismas cifras por día para cada
        búsqueda (consulta) y cada página de la web, para ver qué búsquedas, páginas y secciones suben o bajan
        y separar el tráfico de marca. Pasados esos 120 días, de cada búsqueda sólo conservamos un total por
        mes (clics, impresiones y posición media), durante un máximo de 16 meses y mientras la web esté
        asociada a un cliente activo, para ver cómo evoluciona su posición. De algunas webs conservamos además
        totales mensuales por búsqueda anteriores a esos 16 meses, con los mismos datos de Search Console, que
        importamos una sola vez de nuestra herramienta anterior; se guardan mientras la web esté asociada a un
        cliente activo. Con cada resumen mensual guardamos además las búsquedas y páginas que más visitas
        trajeron ese mes, las búsquedas cerca de la primera página (hasta cinco de cada) y cuántas visitas
        llegaron con la marca y sin ella, para que el resumen entregado no cambie; y los indicadores clave del
        mes según el tipo de cliente (totales de Search Console y Analytics y sus cambios, como clics, visitas,
        conversiones o leads). Las consultas son las que
        Google ya muestra agregadas y anonimizadas en Search Console: no identifican a ninguna persona. No
        guardamos países ni dispositivos.
      </p>
      <p>
        Además, una persona del equipo con permiso de lectura sobre clientes puede hacer preguntas sobre la
        web de un cliente desde su asistente Claude (de Anthropic), conectado a The Agency con su propio
        usuario. Para contestarlas, The Agency consulta Search Console en ese momento (clics, impresiones,
        CTR y posición por fecha, búsqueda, página, país, dispositivo o tipo de resultado, de los últimos 16
        meses) y pasa la respuesta de Google a Claude. Esas consultas no se guardan en The Agency.
      </p>
      <p>
        Para los clientes con informe mensual SEO local, The Agency consulta también en ese momento los clics e
        impresiones de su página principal (por mes, del periodo, del anterior y del mismo periodo del año
        anterior), las búsquedas de esa página (que reparte entre las que llevan la marca y las que no, y de las
        que selecciona las de eventos y celebraciones) y las diez páginas de la web con más clics. Esas cifras se
        guardan con cada versión del informe, para poder rehacerlo sin volver a preguntar, mientras exista el
        cliente.
      </p>
      <h3>Google Analytics (permiso analytics.readonly)</h3>
      <p>
        Con las mismas cuentas, guardamos por propiedad y día: visitas (sesiones), conversiones (eventos
        clave) y las visitas y conversiones que llegan desde asistentes de IA. La fuente de cada visita sólo
        se usa para calcular esa parte; no se guarda. Además, por día, página de entrada y canal (búsqueda
        orgánica, de pago, redes sociales…), guardamos el número de eventos que cuentan como lead para ese
        cliente (los que configuramos en su ficha, como el envío de un formulario), ya agregados por Google,
        durante un máximo de 16 meses; de algunas propiedades incluyen días que importamos una sola vez de
        nuestra herramienta anterior. No guardamos datos de usuarios individuales.
      </p>
      <p>
        Una persona del equipo con permiso de lectura sobre clientes puede consultar además Analytics en el
        momento desde su asistente Claude (sesiones, usuarios, eventos clave, páginas vistas e interacción por
        canal, página de entrada, fuente, campaña, dispositivo, país, ciudad o evento), y The Agency pasa la
        respuesta a Claude sin guardarla. Para el informe mensual SEO local, consulta las sesiones y los usuarios
        nuevos por canal del periodo, del anterior y del año anterior, y los guarda con cada versión del informe.
        En la pestaña Métricas de la ficha del cliente consulta en el momento las visitas, las conversiones y la
        interacción por canal, las visitas por página de entrada y, en tiendas online, las compras y los
        ingresos del periodo y del anterior; esa respuesta sólo se reutiliza 30 minutos en memoria y no se guarda
        ni va a la IA.
      </p>
      <h3>Google Business Profile (permiso business.manage)</h3>
      <p>
        Un administrador conecta, aparte de Search Console, las cuentas de Google que gestionan las fichas de
        nuestros clientes, y en la ficha de cada cliente se eligen sus fichas. Google sólo ofrece este permiso
        con lectura y escritura, pero The Agency sólo lee: nunca cambia, publica ni borra nada en una ficha.
        Leemos la lista de fichas que gestiona la cuenta (nombre, dirección y web, para elegirlas) y, de cada
        ficha elegida, guardamos por día las vistas en la Búsqueda y en Maps (en móvil y ordenador), las
        llamadas, las peticiones de cómo llegar, los clics a la web y, si el negocio las usa, los mensajes,
        las reservas, los pedidos y los clics al menú; y por mes, las búsquedas con las que se vio la ficha y
        cuántas veces (Google sólo da un umbral cuando son pocas). Son cifras que Google ya da agregadas: no
        identifican a ninguna persona. No leemos reseñas, fotos, publicaciones ni mensajes.
      </p>
      <h3>Google Calendar (permiso calendar.readonly)</h3>
      <p>
        Cada persona puede conectar su propio calendario. Leemos el título, la descripción, el inicio y el
        fin de cada evento desde el lunes de esta semana hasta el final de la siguiente, y los guardamos para
        enseñarle su próxima reunión, avisarle antes de que empiece y ponerlas junto a sus bloques de trabajo
        en Mi agenda. No leemos asistentes, organizador, ubicación ni adjuntos. Sólo esa
        persona ve sus eventos dentro de la app. Cada evento importado se borra 30 días después de terminar.
      </p>
      <h3>Calendario «The Agency» (permiso calendar.app.created)</h3>
      <p>
        Opcional y personal: sólo se pide a quien activa «Publicar mis bloques» en Ajustes. Con este permiso la
        app crea en su cuenta un calendario aparte llamado «The Agency» y sólo puede ver y tocar ese
        calendario, nunca los demás. En él escribe un evento por cada bloque de trabajo de esa persona, desde
        el lunes de esta semana hasta cuatro semanas después: el título de la tarea, el nombre del cliente, un
        enlace a la tarea en la app y la hora de inicio y fin. Cada minuto lee los eventos de ese calendario
        (inicio, fin y si se han borrado) para aplicar en la app lo que la persona haya movido o borrado en
        Google. De cada bloque guardamos sólo el identificador de su evento y cuándo cambió por última vez en
        Google. Borrar un evento en Google borra el bloque, nunca la tarea.
      </p>

      <h2>Bing Webmaster Tools</h2>
      <p>
        No es un servicio de Google, pero lo contamos igual. Cada web tiene su propia cuenta de Bing: alguien
        del equipo con permiso para editar el cliente pega en su ficha la clave de la API de esa cuenta y elige cuál de sus sitios es
        la web del cliente. Guardamos sólo esa clave (cifrada), el sitio elegido y quién lo conectó. Cuando
        alguien del equipo pulsa «Comprobar en Bing», la app pregunta a Bing, para las URLs que vigilamos de esa
        web, si las ha rastreado y cuándo, y las impresiones, clics, posición media y búsquedas que trae de cada
        una. Esas cifras se enseñan en ese momento y no se guardan ni se envían a ningún servicio de IA.
        Desconectar borra la clave de la app; la clave sigue activa en Bing hasta que se borre allí.
      </p>

      <h2>Para qué los usamos</h2>
      <ul>
        <li>Seguir el tráfico de las webs de nuestros clientes en su ficha.</li>
        <li>Ver en la ficha qué búsquedas, páginas y secciones ganan o pierden tráfico y cuánto viene de la marca.</li>
        <li>Ver cómo ha evolucionado la posición de cada búsqueda en los últimos meses.</li>
        <li>Ver qué páginas de entrada y qué canales traen leads a cada cliente.</li>
        <li>Ver en la ficha de cada cliente cuántas llamadas, peticiones de cómo llegar y clics a su web trae su ficha de Google, y con qué búsquedas se ve.</li>
        <li>Contestar las preguntas que el equipo hace desde su asistente Claude sobre el tráfico de Google de un cliente, consultando Search Console y Analytics en ese momento.</li>
        <li>Preparar el informe mensual SEO local que reciben los clientes que lo tienen contratado (HTML y PDF), con las cifras de su página principal, de su web y de su ficha de Google.</li>
        <li>Añadir un bloque de cifras al resumen mensual que enviamos a cada cliente y a la página de sólo lectura que el cliente puede abrir con su enlace privado: los totales del mes y, en los mensuales, las búsquedas y páginas que más visitas trajeron, las que están cerca de la primera página, la parte que llega con la marca y, en negocios locales, las llamadas, cómo llegar, clics a la web y vistas de su ficha de Google.</li>
        <li>Enseñar a cada persona su próxima reunión y sus reuniones de la semana junto a sus bloques de trabajo, avisarla antes y, si su equipo lo tiene activado, incluir el título y la hora en su plan de la mañana, que puede publicarse en el canal interno del equipo.</li>
        <li>Que quien lo active vea y mueva sus bloques de trabajo desde su propio Google Calendar.</li>
      </ul>
      <p>
        No usamos estos datos para publicidad, no los vendemos y no los usamos para entrenar modelos de
        inteligencia artificial. Las cifras de Google que guardamos se pintan con código en la app, los
        resúmenes y el enlace del cliente. Sólo llegan a un servicio de IA en dos casos: cuando una persona del
        equipo pregunta desde su asistente Claude (el resumen de tráfico que ya enseña la ficha del cliente y
        las consultas a Search Console y Analytics descritas arriba) y cuando pide a Claude un borrador de los
        textos del informe mensual SEO local, que recibe las cifras ya calculadas de ese informe para
        redactarlos y que el equipo revisa antes de enviarlo. Ni las cifras diarias de Analytics guardadas, ni
        el detalle guardado por búsqueda y página, ni las cifras y búsquedas de las fichas de Google Business se
        envían a ningún servicio de IA.
      </p>
      <p>
        El uso y la transferencia a cualquier otra aplicación de la información recibida de las APIs de Google
        se ajustará a la{" "}
        <a href="https://developers.google.com/terms/api-services-user-data-policy">Política de datos de usuario de los servicios de API de Google</a>,
        incluidos los requisitos de uso limitado.
      </p>

      <h2>Quién los ve</h2>
      <p>
        Las cifras de Search Console, Analytics y Google Business las ven, dentro de la app, las personas con permiso de
        lectura sobre clientes o resúmenes, y el cliente al que pertenecen. Los eventos de calendario sólo los
        ve su dueño. El calendario «The Agency» está en la cuenta de Google de esa persona: lo ve ella y
        quien ella decida en Google. No compartimos los datos con terceros salvo con los proveedores que alojan la app
        (Railway, servidor y base de datos PostgreSQL) y con Anthropic, proveedor de Claude, en las preguntas
        que el equipo hace desde su asistente y en los borradores del informe mensual SEO local.
      </p>

      <h2>Cómo los protegemos</h2>
      <p>
        Los tokens de Google se guardan cifrados. Las conexiones van siempre por HTTPS. Conectar y desconectar
        cuentas de Search Console, Analytics y Google Business sólo lo puede hacer un administrador.
      </p>

      <h2>Cuánto tiempo los guardamos y cómo borrarlos</h2>
      <p>
        Las cifras diarias de Search Console y Analytics se conservan mientras dure la relación con el cliente,
        para poder comparar con meses anteriores. El detalle por búsqueda y página se borra a los 120 días, y
        también cuando la web deja de estar asociada a un cliente activo. El total mensual por búsqueda se
        conserva como mucho 16 meses y se borra antes si la web deja de estar asociada a un cliente activo; el
        importado de nuestra herramienta anterior se conserva mientras la web esté asociada a un cliente activo.
        Las búsquedas y páginas guardadas con un resumen mensual se conservan con ese resumen y se borran
        con él o cuando la web deja de estar asociada a un cliente activo.
        Los leads por página de entrada y canal se conservan como mucho 16 meses y se borran antes si la
        propiedad de Analytics deja de estar asociada a un cliente activo. Las cifras diarias de una ficha de
        Google Business se conservan mientras esté elegida en un cliente activo y las búsquedas por mes, como
        mucho 16 meses; las dos se borran cuando la ficha deja de estar elegida en un cliente activo. Los eventos de calendario importados
        se borran automáticamente 30 días después de terminar.
      </p>
      <ul>
        <li>
          Al desconectar cualquier cuenta de Google en la app, The Agency borra el token guardado y pide a Google
          que revoque su acceso a esa cuenta. La excepción: si la misma cuenta sigue conectada a Search Console y
          a Google Business y se desconecta sólo de una, no se pide la revocación (Google retira el acceso entero
          y se caería también la otra); se pide al desconectarla de la otra, o se puede retirar desde Google.
        </li>
        <li>
          Al desconectar una cuenta de Google Business, el administrador puede elegir borrar también las cifras y
          búsquedas importadas de las fichas que se leían con ella. Si no lo elige, se conservan.
        </li>
        <li>
          Al desconectar una cuenta de Search Console y Analytics, el administrador puede elegir borrar también
          las cifras importadas de las webs y propiedades que se leían con ella; el borrado incluye el detalle
          por búsqueda y página, el total mensual por búsqueda (también el importado de nuestra herramienta
          anterior), las búsquedas y páginas guardadas con los resúmenes mensuales y los leads por página de
          entrada. Si no lo elige, se conservan.
        </li>
        <li>Al desconectar Google Calendar se borran todos los eventos importados de esa persona.</li>
        <li>
          Al dejar de publicar los bloques o al desconectar Google Calendar, la persona puede elegir borrar
          también el calendario «The Agency» de su Google (opción marcada por defecto). Si no lo elige, se
          queda en su cuenta como estaba y ya no se actualiza. En los dos casos la app olvida qué evento
          correspondía a cada bloque.
        </li>
      </ul>
      <p>
        Si quieres que borremos otros datos, escríbenos a <a href={`mailto:${CONTACT}`}>{CONTACT}</a> y lo
        haremos. También puedes retirar el acceso de The Agency en cualquier momento desde{" "}
        <a href="https://myaccount.google.com/permissions">myaccount.google.com/permissions</a>.
      </p>

      <h2 lang="en">In English</h2>
      <div lang="en" className="space-y-3">
        <p>
          This policy covers The Agency (agency.magnifytools.com), operated by Magnify. Contact: {CONTACT}.
        </p>
        <p>
          <strong>Google Search Console (webmasters.readonly)</strong>: an admin connects a Google account
          with access to our clients' websites. We store that account's email and an encrypted token, and for
          each website one daily total of clicks, impressions and average position, and for 120 days the
          same daily figures per search query and per page, as aggregated and anonymised by Google, to see
          which searches, pages and sections gain or lose traffic and how much comes from the brand. Beyond
          those 120 days, we keep only a monthly total per search query (clicks, impressions and average
          position) for up to 16 months while the site is linked to an active client, to show how its
          position evolves. For some sites we also keep monthly per-query totals older than those 16 months,
          with the same Search Console data, imported once from our previous tool; they are kept while the
          site is linked to an active client. With each monthly report we also store that month's top
          searches and pages, the searches close to the first page (up to five of each) and how many clicks
          came with and without the brand, plus that month's key indicators for the client's type (Search
          Console and Analytics totals and their changes, such as clicks, sessions, key events or leads), so a
          delivered report does not change. No countries or devices are stored. In addition, a team member
          with read access to clients can ask about a client's website from their Claude assistant (by
          Anthropic), connected to The Agency with their own user. To answer, The Agency queries Search
          Console at that moment (clicks, impressions, CTR and position by date, query, page, country, device
          or search appearance, for the last 16 months) and passes Google's response to Claude. Those queries
          are not stored in The Agency. For clients with a monthly local SEO report, The Agency also queries,
          at that moment, the clicks and impressions of their main page (per month, for the period, the
          previous one and the same period a year earlier), that page's searches (split into branded and
          non-branded, and selecting those about events and celebrations) and the ten pages of the site with
          the most clicks, and stores those figures with each version of the report while the client exists.
        </p>
        <p>
          <strong>Google Analytics (analytics.readonly)</strong>: per property and day, sessions, key events,
          and sessions and key events coming from AI assistants. The session source is only used to compute
          that share and is not stored. We also store, per day, landing page and channel (organic search,
          paid search, social…), the number of events that count as a lead for that client (as configured in
          the app, such as a form submission), already aggregated by Google, for up to 16 months; for some
          properties this includes days imported once from our previous tool. No user-level data. A team member
          with read access to clients can also query Analytics on demand from their Claude assistant (sessions,
          users, key events, page views and engagement by channel, landing page, source, campaign, device,
          country, city or event); the answer goes to Claude and is not stored. For the monthly local SEO report
          we query sessions and new users by channel for the period, the previous one and a year earlier, and
          store them with each version of the report. The client's Metrics tab queries on demand sessions, key
          events and engagement by channel, sessions by landing page and, for online shops, purchases and revenue
          for the period and the previous one; that answer is only reused for 30 minutes in memory, is not stored
          and does not go to AI.
        </p>
        <p>
          <strong>Google Business Profile (business.manage)</strong>: an admin connects, separately from Search
          Console, the Google accounts that manage our clients' Business Profiles, and each client's profiles are
          picked in the app. Google only offers this permission as read and write, but The Agency only reads: it
          never changes, posts or deletes anything on a profile. We read the list of profiles the account
          manages (name, address and website, to pick them) and, for each picked profile, store per day the
          views on Search and Maps (mobile and desktop), calls, direction requests, website clicks and, when the
          business uses them, conversations, bookings, food orders and menu clicks; and per month, the search
          keywords the profile was seen for and how many times (Google only gives a threshold when they are few).
          These figures come aggregated from Google and identify no one. We do not read reviews, photos, posts or
          messages. They are shown in the client's page and, for local businesses, in the key figures of the
          monthly report; they are never sent to any AI service. Daily figures are kept while the profile is
          picked for an active client and monthly keywords for up to 16 months; both are deleted when the profile
          is no longer picked for an active client, and the admin can choose to delete them when disconnecting
          the account.
        </p>
        <p>
          <strong>Google Calendar (calendar.readonly)</strong>: each user may connect their own calendar. We
          read the title, description, start and end of events from Monday of the current week to the end
          of the next one and store them to show that user their next meeting, remind them before it starts
          and place them next to their work blocks in their agenda; if their team enables it, the title
          and time appear in their morning plan, which can be posted to the team's internal channel. We do not
          read attendees, organizer, location or attachments. Only that user sees their events in the app.
          Each imported event is deleted 30 days after it ends.
        </p>
        <p>
          <strong>"The Agency" calendar (calendar.app.created)</strong>: optional and per user, requested only
          when a user turns on "Publish my blocks" in Settings. With this permission the app creates a separate
          calendar called "The Agency" in their account and can only see and change that calendar, never the
          others. It writes one event per work block of that user, from Monday of the current week to four
          weeks later: the task title, the client name, a link to the task in the app and the start and end
          time. Every minute it reads the events of that calendar (start, end and whether they were deleted) to
          apply in the app what the user moved or deleted in Google. For each block we only store its event
          ID and when it last changed in Google. Deleting an event in Google deletes the block, never the
          task. The calendar lives in the user's Google account and is visible to them and to whoever they
          share it with in Google. When they stop publishing or disconnect Google Calendar they can choose to
          also delete that calendar from Google (checked by default); otherwise it stays as it was and is no
          longer updated.
        </p>
        <p>
          <strong>Bing Webmaster Tools</strong> (not Google): each website has its own Bing account. A team
          member allowed to edit the client pastes that account's API key in the client's settings and picks which of its sites is the client's
          website. We store only that key (encrypted), the chosen site and who connected it. When a team member
          clicks "Check in Bing", the app asks Bing, for the URLs we monitor on that website, whether and when
          it crawled them, plus their impressions, clicks, average position and search queries. Those figures
          are shown at that moment; they are not stored and not sent to any AI service. Disconnecting deletes
          the key from the app; it stays active in Bing until it is deleted there.
        </p>
        <p>
          Search Console and Analytics figures are shown to app users with read access to clients or reports,
          added to the monthly report sent to that client (totals and, in monthly reports, that month's top
          searches and pages, near-first-page searches and brand share), and shown on the client's private
          read-only page.
          We do not use Google data for advertising, do not sell it, and do not use it to train AI models.
          Stored Google figures are rendered by code. They reach an AI service only when a team member asks
          from their Claude assistant (the traffic summary already shown on the client's page and the live
          Search Console and Analytics queries described above) and when they ask Claude to draft the texts of
          a monthly local SEO report, which receives that report's already computed figures and is reviewed by
          the team before it is sent. Stored daily Analytics figures and the stored per-query and per-page
          detail are never sent to any AI service. Data is shared only with our hosting providers (Railway,
          PostgreSQL database) and with Anthropic, Claude's provider, for the questions our team asks from
          their assistant and the local SEO report drafts.
        </p>
        <p>
          The Agency's use and transfer to any other app of information received from Google APIs will adhere
          to the{" "}
          <a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>,
          including the Limited Use requirements.
        </p>
        <p>
          Tokens are stored encrypted and all traffic uses HTTPS. Search Console and Analytics daily figures
          are kept for the duration of the client relationship to allow comparisons with previous months.
          Query and page detail is deleted after 120 days or when the site is no longer linked to an active
          client. Monthly per-query totals are kept for up to 16 months and deleted earlier when the site is
          no longer linked to an active client; those imported from our previous tool are kept while the site
          is linked to an active client. The searches and pages stored with a monthly report are kept with
          that report and deleted with it or when the site is no longer linked to an active client. Lead events per landing page and channel are kept for up to 16 months
          and deleted earlier when the Analytics property is no longer linked to an active client. Imported
          calendar events are deleted automatically 30 days
          after they end. Disconnecting any Google
          account deletes the stored token and asks Google to revoke The Agency's access to it, except when the
          same account is still connected to the other of Search Console and Google Business (Google revokes
          the whole access, so it would break the other one too). When
          disconnecting a Search Console and Analytics account, the admin can choose to also delete the
          figures imported for the websites and properties read through it, including query and page detail,
          monthly per-query totals (also those imported from our previous tool), the searches and pages
          stored with monthly reports and lead events per landing page; otherwise they are kept.
          Disconnecting Google Calendar deletes all of that user's imported events. To have other data
          deleted, email {CONTACT}. You can revoke The Agency's access at any time at
          myaccount.google.com/permissions.
        </p>
      </div>
    </LegalLayout>
  )
}

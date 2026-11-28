import { describe, expect, it } from "vitest"

import { engineHref, engineNumber, suggestEngineClient } from "./engine"
import type { EngineClientOption } from "./types"

const option = (over: Partial<EngineClientOption>): EngineClientOption => ({
  engine_client_id: "7a83db12-0000-4000-8000-000000000001", slug: "fit-generation", name: "Fit Generation",
  domains: ["fitgeneration.es"], agency_client_id: null, engine_url: null, ...over,
})

describe("engineHref", () => {
  it("abre la ficha del cliente enlazado con su engine_url", () => {
    expect(engineHref({ engine_client_id: "x", engine_url: "https://engine.magnifytools.com/?client=x", gsc_url: "sc-domain:a.es" }))
      .toBe("https://engine.magnifytools.com/?client=x")
  })

  it("sin enlace (o con un enlace que no es http) sigue buscando por dominio", () => {
    expect(engineHref({ gsc_url: "sc-domain:fitgeneration.es" })).toBe("https://engine.magnifytools.com/?domain=fitgeneration.es")
    expect(engineHref({ engine_client_id: "x", engine_url: "javascript:alert(1)", website: "https://www.sage.com/es-es/" }))
      .toBe("https://engine.magnifytools.com/?domain=sage.com")
    expect(engineHref({})).toBe("https://engine.magnifytools.com/")
  })
})

describe("suggestEngineClient", () => {
  const client = { id: 1, gsc_url: "sc-domain:fitgeneration.es", website: null }

  it("sugiere el cliente de Engine con el mismo dominio registrable", () => {
    const fit = option({ domains: ["www.fitgeneration.es"] })
    expect(suggestEngineClient(client, [option({ engine_client_id: "otro", domains: ["sage.com"] }), fit])).toBe(fit)
  })

  it("compara por dominio registrable aunque Engine mande un subdominio", () => {
    const blog = option({ domains: ["blog.fitgeneration.es"] })
    expect(suggestEngineClient(client, [blog])).toBe(blog)
  })

  it("no sugiere uno enlazado a otro cliente, ni elige entre varios que casan", () => {
    expect(suggestEngineClient(client, [option({ agency_client_id: 9 })])).toBeNull()
    expect(suggestEngineClient(client, [option({}), option({ engine_client_id: "dos" })])).toBeNull()
    expect(suggestEngineClient(client, [option({ agency_client_id: 1 })])?.agency_client_id).toBe(1)
  })

  it("sin web ni propiedad no sugiere nada", () => {
    expect(suggestEngineClient({ id: 1 }, [option({})])).toBeNull()
  })
})

describe("engineNumber", () => {
  it("un dato que Engine no tiene es una raya, no un cero", () => {
    expect(engineNumber(null)).toBe("—")
    expect(engineNumber(undefined)).toBe("—")
    expect(engineNumber(0)).toBe("0")
    expect(engineNumber(19128877)).toBe("19.128.877")
  })
})

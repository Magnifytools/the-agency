import { describe, expect, it } from "vitest"

import { registrableDomain } from "./domains"

describe("registrableDomain", () => {
  it("takes the domain of a Search Console property", () => {
    expect(registrableDomain("sc-domain:fitgeneration.es")).toBe("fitgeneration.es")
    expect(registrableDomain("https://www.sage.com/es-es/")).toBe("sage.com")
    expect(registrableDomain("https://tienda.acme.com/")).toBe("acme.com")
  })

  it("keeps the country level of .com.es / .co.uk", () => {
    expect(registrableDomain("https://www.dental-sonrisa.com.es/es/")).toBe("dental-sonrisa.com.es")
    expect(registrableDomain("sc-domain:acme.co.uk")).toBe("acme.co.uk")
    expect(registrableDomain("blog.acme.co.uk")).toBe("acme.co.uk")
  })

  it("accepts a website written without scheme, in capitals or with a trailing dot", () => {
    expect(registrableDomain("WWW.Ejemplo.ES")).toBe("ejemplo.es")
    expect(registrableDomain("  ejemplo.es/contacto  ")).toBe("ejemplo.es")
    expect(registrableDomain("http://ejemplo.es./")).toBe("ejemplo.es")
  })

  it("returns null when there is no domain", () => {
    expect(registrableDomain(null)).toBeNull()
    expect(registrableDomain(undefined)).toBeNull()
    expect(registrableDomain("   ")).toBeNull()
    expect(registrableDomain("localhost")).toBeNull()
    expect(registrableDomain("https://192.168.1.10/")).toBeNull()
    expect(registrableDomain("http://")).toBeNull()
  })
})

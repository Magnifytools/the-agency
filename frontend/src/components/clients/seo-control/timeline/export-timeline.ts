/**
 * Descarga del cronograma: el mismo SVG que se ve (sin el cursor) como SVG o
 * como PNG al doble de resolución, en el navegador y sin dependencias.
 */
export function timelineSvgMarkup(svg: SVGSVGElement): string {
  const clone = svg.cloneNode(true) as SVGSVGElement
  clone.querySelectorAll("[data-export='skip']").forEach((node) => node.remove())
  const box = svg.viewBox.baseVal
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg")
  clone.setAttribute("width", String(box.width))
  clone.setAttribute("height", String(box.height))
  clone.removeAttribute("class")
  clone.removeAttribute("tabindex")
  return new XMLSerializer().serializeToString(clone)
}

function download(href: string, filename: string) {
  const link = document.createElement("a")
  link.href = href
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
}

export function downloadSvg(svg: SVGSVGElement, filename: string) {
  const url = URL.createObjectURL(new Blob([timelineSvgMarkup(svg)], { type: "image/svg+xml" }))
  download(url, `${filename}.svg`)
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function downloadPng(svg: SVGSVGElement, filename: string, scale = 2): Promise<void> {
  const box = svg.viewBox.baseVal
  const markup = timelineSvgMarkup(svg)
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => {
      const canvas = document.createElement("canvas")
      canvas.width = Math.round(box.width * scale)
      canvas.height = Math.round(box.height * scale)
      const context = canvas.getContext("2d")
      if (!context) { reject(new Error("canvas")); return }
      context.scale(scale, scale)
      context.drawImage(image, 0, 0, box.width, box.height)
      canvas.toBlob((blob) => {
        if (!blob) { reject(new Error("png")); return }
        const url = URL.createObjectURL(blob)
        download(url, `${filename}.png`)
        setTimeout(() => URL.revokeObjectURL(url), 1000)
        resolve()
      }, "image/png")
    }
    image.onerror = () => reject(new Error("svg"))
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`
  })
}

/** «cronograma-cool-dreams-2026-07-01-2026-12-14» */
export function timelineFilename(clientName: string, start: string, end: string): string {
  const slug = clientName.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "cliente"
  return `cronograma-${slug}-${start}-${end}`
}

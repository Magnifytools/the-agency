export const MAX_FILES = 5
const MAX_BYTES = 5 * 1024 * 1024
export const FILE_TYPES = ".png,.jpg,.jpeg,.gif,.webp,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.md,.html,.htm,.zip"

export function validateSuggestionFiles(files: File[]): string {
  if (files.length > MAX_FILES) return "Puedes adjuntar hasta 5 archivos."
  if (files.some((file) => !file.size)) return "Hay un archivo vacío."
  if (files.reduce((sum, file) => sum + file.size, 0) > MAX_BYTES) return "Los adjuntos superan los 5 MB en total."
  return ""
}

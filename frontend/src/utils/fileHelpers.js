// MIME type to file category mapping
const getFileCategory = (filename, mimeType) => {
  const ext = filename?.split('.').pop()?.toLowerCase()

  // PDF
  if (mimeType === 'application/pdf' || ext === 'pdf') {
    return 'pdf'
  }

  // Word documents
  if (
    mimeType === 'application/msword' ||
    mimeType ===
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    ext === 'doc' ||
    ext === 'docx'
  ) {
    return 'word'
  }

  // Excel spreadsheets
  if (
    mimeType === 'application/vnd.ms-excel' ||
    mimeType ===
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
    ext === 'xls' ||
    ext === 'xlsx'
  ) {
    return 'excel'
  }

  // Text files
  if (mimeType === 'text/plain' || ext === 'txt') {
    return 'text'
  }

  // Archives
  if (
    mimeType === 'application/zip' ||
    mimeType === 'application/x-zip-compressed' ||
    mimeType === 'application/x-rar-compressed' ||
    mimeType === 'application/vnd.rar' ||
    ext === 'zip' ||
    ext === 'rar'
  ) {
    return 'archive'
  }

  return 'document'
}

// Format file size to human-readable format
const formatFileSize = bytes => {
  if (!bytes) return 'Unknown size'
  if (bytes === 0) return '0 Bytes'

  const k = 1024
  const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB']
  const i = Math.floor(Math.log(bytes) / Math.log(k))

  return Math.round((bytes / Math.pow(k, i)) * 100) / 100 + ' ' + sizes[i]
}

// Get file extension from filename
const getFileExtension = filename => {
  if (!filename) return ''
  const ext = filename.split('.').pop()?.toLowerCase()
  return ext || ''
}

// Check if file type supports preview
const supportsPreview = (filename, mimeType) => {
  const category = getFileCategory(filename, mimeType)
  return ['pdf', 'text'].includes(category)
}

const fileHelpers = {
  getFileCategory,
  formatFileSize,
  getFileExtension,
  supportsPreview
}

export default fileHelpers

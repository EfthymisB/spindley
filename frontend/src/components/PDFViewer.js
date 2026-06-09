import React, { useEffect, useRef, useState } from 'react'
import './PDFViewer.css'

import pdfjsLib from './pdfjs'

async function renderPdfPage ({ pdf, pageNumber, canvas, scale = 1 }) {
  const page = await pdf.getPage(pageNumber)
  const viewport = page.getViewport({ scale })

  canvas.width = viewport.width
  canvas.height = viewport.height

  const ctx = canvas.getContext('2d')

  await page.render({
    canvasContext: ctx,
    viewport
  }).promise
}

export default function PdfViewer ({ arrayBuffer }) {
  const canvasRef = useRef(null)
  const [pdf, setPdf] = useState(null)
  const [page, setPage] = useState(1)

  useEffect(() => {
    if (!arrayBuffer) return

    pdfjsLib
      .getDocument({ data: new Uint8Array(arrayBuffer) })
      .promise.then(setPdf)
  }, [arrayBuffer])

  useEffect(() => {
    if (!pdf || !canvasRef.current) return

    renderPdfPage({
      pdf,
      pageNumber: page,
      canvas: canvasRef.current,
      scale: 1.2
    })
  }, [pdf, page])

  if (!pdf) return <div>Loading PDF…</div>

  return (
    <div className='pdf-viewer'>
      <canvas ref={canvasRef} />
      <div className='pdf-viewer-container'>
        <button
          className='pdf-viewer-btn'
          disabled={page === 1}
          onClick={() => setPage(p => p - 1)}
        >
          Prev
        </button>
        <span>
          Page {page} / {pdf.numPages}
        </span>
        <button
          className='pdf-viewer-btn'
          disabled={page === pdf.numPages}
          onClick={() => setPage(p => p + 1)}
        >
          Next
        </button>
      </div>
    </div>
  )
}

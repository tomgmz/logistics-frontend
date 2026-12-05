import { Suspense } from 'react'
import DataExportPage from './DataExportPage'

export const metadata = {
  title: 'Download Your Data',
}

export default function DataExportPageWrapper() {
  return (
    <Suspense fallback={<div className="bg-[#0a0a0a]" style={{ minHeight: '100dvh' }} />}>
      <DataExportPage />
    </Suspense>
  )
}

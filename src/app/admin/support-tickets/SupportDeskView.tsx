'use client'

import { Suspense, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { TabsMinimal } from '@/components/ui/untitled/tabs'
import ConversationsView from './ConversationsView'

/**
 * The Support page (Company Administrator + Operations Manager), user
 * 2026-12-07 (tickets removed):
 *   Conversations  open client conversations, answered here
 *   Transcripts    closed ones (resolved by staff or closed by themselves),
 *                  read-only and final: the end of the flow
 * ?tab=transcripts opens Transcripts; notifications link ?tab=conversations.
 * An old ?tab=tickets link opens Conversations.
 */
type Section = 'conversations' | 'transcripts'

export default function SupportDeskView() {
  return <Suspense fallback={null}><SupportDesk /></Suspense>
}

function SupportDesk() {
  const asked = useSearchParams().get('tab')
  const [section, setSection] = useState<Section>(asked === 'transcripts' ? 'transcripts' : 'conversations')

  const switcher = (
    <TabsMinimal
      label="Support section"
      items={[{ id: 'conversations', label: 'Conversations' }, { id: 'transcripts', label: 'Transcripts' }]}
      selectedKey={section}
      onSelectionChange={(k) => {
        setSection(k)
        const url = new URL(window.location.href)
        url.searchParams.set('tab', k)
        window.history.replaceState(null, '', url.toString())
      }}
    />
  )

  // Keyed, so each tab keeps its own filters and an open panel doesn't carry over.
  return <ConversationsView key={section} switcher={switcher} mode={section === 'transcripts' ? 'transcripts' : 'open'} />
}

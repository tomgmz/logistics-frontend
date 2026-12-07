'use client'

import { ReactNode, useEffect } from 'react'
import { CalendarRange, Files, History, MapPin, LayoutDashboard, MessagesSquare, TriangleAlert } from 'lucide-react'
import { archiveNavItem } from '@/components/archive/archiveNav'
import ReusableDashboardShell from '@/components/layout/ReusableDashboardShell'
import { useAuthStore } from '@/lib/store/auth.store'
import { goHomeSignedOut } from '@/lib/auth-redirect'

const NAV_ITEMS = [
  { href: '/operations_admin/dashboard', label: 'Dashboard', icon: <LayoutDashboard size={20} /> },
  { href: '/operations_admin/booking-management', label: 'Booking Management', icon: <CalendarRange size={20} /> },
  { href: '/operations_admin/transit-tracking', label: 'Transit Tracking', icon: <MapPin size={20} /> },
  { href: '/operations_admin/reports', label: 'Reports', icon: <TriangleAlert size={20} /> },
  { href: '/operations_admin/transaction-history', label: 'Transaction History', icon: <History size={20} /> },
  { href: '/operations_admin/document-management', label: 'Document Management', icon: <Files size={20} /> },
  { href: '/operations_admin/support-tickets', label: 'Support', icon: <MessagesSquare size={20} /> },
  // Every archived record of this portal, one tab per module (2026-11-11).
  archiveNavItem('operations_admin'),
]

export default function OperationsAdminLayout({ children }: { children: ReactNode }) {
  const user = useAuthStore((s) => s.user)
  const hasHydrated = useAuthStore((s) => s.hasHydrated)

  useEffect(() => {
    if (!hasHydrated) return
    if (!user || user.role !== 'operations_manager') goHomeSignedOut()
  }, [hasHydrated, user])

  if (!hasHydrated || !user || user.role !== 'operations_manager') {
    return <div className="min-h-dvh bg-[#0a0a0a]" />
  }

  return <ReusableDashboardShell navItems={NAV_ITEMS}>{children}</ReusableDashboardShell>
}


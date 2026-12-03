"use client"

import * as React from "react"

import { NavMain } from "@/components/nav-main"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar"
import { ListIcon, ChartBarIcon, UsersIcon, Settings2Icon, CircleHelpIcon, SearchIcon, DatabaseIcon, FileChartColumnIcon, FileIcon, CommandIcon, BellIcon, CurrencyIcon, StarIcon, ScanSearch, ClockIcon, BriefcaseIcon, Trash2Icon, FilterIcon, GlobeIcon, BookOpenIcon, TrendingUpIcon, TagIcon, InboxIcon } from "lucide-react"
import Link from "next/link"
import { InboxNavBadge } from "@/components/inbox/inbox-nav-badge"

const data = {
  user: {
    name: "shadcn",
    email: "m@example.com",
    avatar: "/avatars/shadcn.jpg",
  },
  navSecondary: [
    {
      title: "Settings",
      url: "#",
      icon: (
        <Settings2Icon
        />
      ),
    },
    {
      title: "Get Help",
      url: "#",
      icon: (
        <CircleHelpIcon
        />
      ),
    },
    {
      title: "Search",
      url: "#",
      icon: (
        <SearchIcon
        />
      ),
    },
  ],
  documents: [
    {
      name: "Data Library",
      url: "#",
      icon: (
        <DatabaseIcon
        />
      ),
    },
    {
      name: "Reports",
      url: "#",
      icon: (
        <FileChartColumnIcon
        />
      ),
    },
    {
      name: "Word Assistant",
      url: "#",
      icon: (
        <FileIcon
        />
      ),
    },
  ],
  alerts: [
    {
      title: "Alerts",
      url: "/alerts",
      icon: (
        <BellIcon
        />
      ),
    },
    {
      title: "Add Alert",
      url: "/alerts/add",
      icon: (
        <ListIcon
        />
      ),
    },
    {
      title: "Alert Monitoring",
      url: "/alerts/audit",
      icon: (
        <ChartBarIcon
        />
      ),
    },
    {
      title: "Signal Performance",
      url: "/alerts/performance",
      icon: (
        <TrendingUpIcon
        />
      ),
    },
    {
      title: "Delete Alerts",
      url: "/alerts/delete",
      icon: (
        <Trash2Icon
        />
      ),
    },
    {
      title: "Portfolios",
      url: "/portfolios",
      icon: (
        <BriefcaseIcon
        />
      ),
    },
  ],
  inbox: [
    {
      title: "Inbox",
      url: "/inbox",
      icon: (
        <InboxIcon
        />
      ),
      badge: <InboxNavBadge />,
    },
    {
      title: "In-App Channels",
      url: "/inbox/channels",
      icon: (
        <Settings2Icon
        />
      ),
    },
  ],
  discord: [
    {
      title: "Discord Channels",
      url: "/discord",
      icon: (
        <UsersIcon
        />
      ),
    },
    {
      title: "Custom Channels",
      url: "/discord/custom",
      icon: (
        <FilterIcon
        />
      ),
    },
    {
      title: "Ticker Channels",
      url: "/discord/tickers",
      icon: (
        <TagIcon
        />
      ),
    },
  ],
  database: [
    {
      title: "Indicator Library",
      url: "/indicators",
      icon: (
        <BookOpenIcon
        />
      ),
    },
    {
      title: "Scanner",
      url: "/scanner",
      icon: (
        <ScanSearch
        />
      ),
    },
    {
      title: "Price Database",
      url: "/price-database",
      icon: (
        <CurrencyIcon
        />
      ),
    },
    {
      title: "Stock",
      url: "/database/stock",
      icon: (
        <StarIcon
        />
      ),
    },
    {
      title: "Scheduler Status",
      url: "/scheduler",
      icon: (
        <ClockIcon
        />
      ),
    },
    {
      title: "Exchange Hours",
      url: "/exchange-hours",
      icon: (
        <GlobeIcon
        />
      ),
    },
  ]
}

export function AppSidebar({ ...props }: React.ComponentProps<typeof Sidebar>) {
  return (
    <Sidebar collapsible="offcanvas" {...props}>
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              asChild
              className="data-[slot=sidebar-menu-button]:p-1.5!"
            >
              <Link href={'/'}>
                <CommandIcon className="size-5!" />
                <span className="text-base font-semibold">Kovich Stock Alerts</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <NavMain items={data.alerts} title="Alerts" />
        <NavMain items={data.inbox} title="Inbox" />
        <NavMain items={data.discord} title="Discord" />
        <NavMain items={data.database} title="Data" />
      </SidebarContent>
      <SidebarFooter>
      </SidebarFooter>
    </Sidebar>
  )
}

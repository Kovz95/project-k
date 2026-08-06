"use client"

import * as React from "react"

import { NavDocuments } from "@/components/nav-documents"
import { NavMain } from "@/components/nav-main"
import { NavSecondary } from "@/components/nav-secondary"
import { NavUser } from "@/components/nav-user"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar"
import { LayoutDashboardIcon, ListIcon, ChartBarIcon, FolderIcon, UsersIcon, CameraIcon, FileTextIcon, Settings2Icon, CircleHelpIcon, SearchIcon, DatabaseIcon, FileChartColumnIcon, FileIcon, CommandIcon, BellIcon, CurrencyIcon, StarIcon, ScanSearch, ClockIcon, BriefcaseIcon, Trash2Icon, FilterIcon, GlobeIcon, HeartPulseIcon, BookOpenIcon } from "lucide-react"
import { NavAlerts } from "./nav-alerts"
import Link from "next/link"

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
      title: "Alert Audit",
      url: "/alerts/audit",
      icon: (
        <ChartBarIcon
        />
      ),
    },
    {
      title: "Alert Health",
      url: "/alerts/health",
      icon: (
        <HeartPulseIcon
        />
      ),
    },
    {
      title: "Alert History",
      url: "/alerts/history",
      icon: (
        <FolderIcon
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
  discord: [
    {
      title: "Hourly Discord Management",
      url: "/discord/hourly",
      icon: (
        <UsersIcon
        />
      ),
    },
    {
      title: "Daily Discord Management",
      url: "/discord/daily",
      icon: (
        <ChartBarIcon
        />
      ),
    },
    {
      title: "Weekly Discord Management",
      url: "/discord/weekly",
      icon: (
        <FolderIcon
        />
      ),
    },
    {
      title: "Monthly Discord Management",
      url: "/discord/monthly",
      icon: (
        <FolderIcon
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
        <NavMain items={data.discord} title="Discord" />
        <NavMain items={data.database} title="Data" />
      </SidebarContent>
      <SidebarFooter>
      </SidebarFooter>
    </Sidebar>
  )
}

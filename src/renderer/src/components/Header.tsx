import { useTranslate } from '@tolgee/react'
import React, { useState, useRef, useEffect, useCallback, useId } from 'react'
import { useLocation, Link } from 'wouter'
import { useQuery } from '@tanstack/react-query'
import {
  Settings,
  Menu,
  Keyboard,
  FileText,
  Info,
  GraduationCap,
  Bell,
  Search,
  X,
  ChevronUp,
  Play,
  PackagePlus,
  Library,
  ExternalLink
} from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetClose } from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import SettingsDialog from './SettingsDialog'
import KeyboardShortcutsModal from './KeyboardShortcutsModal'
import AchievementsPopover from './AchievementsPopover'
import NotificationsPopover from './NotificationsPopover'
import { api } from '@/api'
import { getRankTitle } from '@/lib/advancement'
import { useNotifications } from '@/lib/notifications'
import type { IPlayerData } from '@shared/schema'
import marine from '@/assets/marine.webp'
import sergeant from '@/assets/sergeant.webp'
import doomSlayer from '@/assets/DoomSlayer.webp'
import './Header.css'

import { createLogger } from '@shared/logger'

const log = createLogger('Headerx')
const RANK_IMAGES: Record<string, string> = {
  marine,
  sergeant,
  slayer: doomSlayer
}

const rankImage = (rank?: string): string => RANK_IMAGES[rank ?? ''] ?? marine

interface HeaderProps {
  onSearch: (query: string, includeAllMods?: boolean) => void // Add a flag to include all mods
  enableLiveSearch?: boolean // Enable live search (filter as you type)
}

export const Header: React.FC<HeaderProps> = ({ onSearch, enableLiveSearch }) => {
  const { t } = useTranslate('desktop')
  const [location, setLocation] = useLocation()
  const [searchQuery, setSearchQuery] = useState('')
  const [isSearchOpen, setIsSearchOpen] = useState(false)
  const searchId = useId()
  const [isSettingsOpen, setIsSettingsOpen] = useState(false)
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false)
  const [isDrawerOpen, setIsDrawerOpen] = useState(false)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const searchToggleRef = useRef<HTMLButtonElement>(null)

  const focusSearch = useCallback((): void => {
    setIsSearchOpen(true)
    requestAnimationFrame(() => searchInputRef.current?.focus())
  }, [])

  const closeSearch = useCallback((): void => {
    setIsSearchOpen(false)
    if (searchToggleRef.current?.getClientRects().length) searchToggleRef.current.focus()
    else searchInputRef.current?.blur()
  }, [])

  const isTypingOnInput = (): boolean => {
    const el = document.activeElement
    return !!(
      el &&
      (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || (el as HTMLElement).isContentEditable)
    )
  }

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (
        event.key === '/' &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !isTypingOnInput()
      ) {
        event.preventDefault()
        focusSearch()
      }

      if (
        event.key === 'i' &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !isTypingOnInput()
      ) {
        setLocation('/install?tab=install')
        window.dispatchEvent(new CustomEvent('uac:switch-tab'))
      }

      if (
        event.key === 'm' &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !isTypingOnInput()
      ) {
        setLocation('/install?tab=files')
        window.dispatchEvent(new CustomEvent('uac:switch-tab'))
      }

      if (
        event.key === 'w' &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !isTypingOnInput()
      ) {
        setLocation('/install?tab=wads')
        window.dispatchEvent(new CustomEvent('uac:switch-tab'))
      }

      if (
        event.key === 'l' &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !isTypingOnInput()
      ) {
        setLocation('/')
      }

      if (event.key === '.' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault()
        setIsSettingsOpen(true)
      }

      if (
        event.key === '?' &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !isTypingOnInput()
      ) {
        event.preventDefault()
        setIsShortcutsOpen(true)
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [setLocation, focusSearch])

  const { data: settings } = useQuery({
    queryKey: ['/api/settings'],
    queryFn: api.getSettings
  })

  const { data: appVersion } = useQuery({
    queryKey: ['/api/version'],
    queryFn: api.getVersion
  })

  const { data: playerData } = useQuery<IPlayerData>({
    queryKey: ['/api/player-data'],
    queryFn: api.getPlayerData,
    staleTime: 30_000
  })

  const { unreadCount } = useNotifications()

  const databaseLink = settings?.databaseLinkPresets?.[settings?.selectedPresetIndex ?? 0]
  const route = location.split('?')[0]
  const operatorRank = getRankTitle(playerData?.rank ?? settings?.rank)
  const operatorLabel = t('navigation.operatorProfile', 'Operator profile: {name}, {rank}', {
    name: 'Guy, Doom',
    rank: operatorRank
  })
  const navItems = [
    {
      href: '/',
      label: t('navigation.launch', 'LAUNCH'),
      active: route === '/',
      icon: Play,
      external: false
    },
    {
      href: databaseLink?.url ?? 'https://www.moddb.com/games/doom-ii',
      label: databaseLink?.name ?? 'MODDB',
      active: false,
      icon: ExternalLink,
      external: true
    },
    {
      href: '/install?tab=install',
      label: t('navigation.install', 'INSTALL'),
      active: route === '/install',
      icon: PackagePlus,
      external: false
    },
    {
      href: '/registry',
      label: t('navigation.registry', 'REGISTRY'),
      active: route === '/registry',
      icon: Library,
      external: false
    }
  ]

  const updateSearch = (query: string): void => {
    setSearchQuery(query)
    if (enableLiveSearch) onSearch(query, false)
  }

  const handleSearch = (e: React.FormEvent): void => {
    e.preventDefault()
    onSearch(searchQuery, true)
  }

  const openSettings = (): void => {
    setIsSettingsOpen(true)
  }

  const closeSettings = (): void => {
    setIsSettingsOpen(false)
  }

  return (
    <header
      className="app-header bg-app-secondary border-b border-app shrink-0"
      data-testid="app-header"
    >
      <div className="app-header-content">
        <form
          id={searchId}
          className="app-header-search"
          data-open={isSearchOpen}
          onSubmit={handleSearch}
          role="search"
        >
          <div className="relative flex-1 min-w-0">
            <Input
              ref={searchInputRef}
              data-testid="header-search-input"
              type="text"
              aria-label={t('navigation.searchLabel', 'Search protocols and mods')}
              placeholder={t('navigation.search', 'DATABASE QUERY /')}
              className="bg-app-primary text-app-primary pr-9"
              value={searchQuery}
              onFocus={() => setIsSearchOpen(true)}
              onChange={(event) => updateSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault()
                  event.stopPropagation()
                  closeSearch()
                }
              }}
            />
            {searchQuery && (
              <button
                type="button"
                aria-label={t('navigation.clearSearch', 'Clear search')}
                className="absolute right-1 top-1 h-8 w-8 flex items-center justify-center rounded text-app-muted hover:bg-app-hover hover:text-app-primary"
                onClick={() => {
                  updateSearch('')
                  searchInputRef.current?.focus()
                }}
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
          <button
            type="button"
            className="app-header-search-close h-10 w-10 shrink-0 items-center justify-center rounded bg-app-primary hover:bg-app-hover"
            aria-label={t('navigation.closeSearch', 'Close search')}
            onClick={closeSearch}
          >
            <ChevronUp className="h-5 w-5" />
          </button>
        </form>

        <button
          ref={searchToggleRef}
          type="button"
          className="app-header-search-toggle relative h-10 w-10 shrink-0 items-center justify-center rounded bg-app-primary hover:bg-app-hover"
          aria-label={
            searchQuery
              ? t('navigation.activeSearch', 'Search: {query}', { query: searchQuery })
              : t('navigation.openSearch', 'Open search')
          }
          title={searchQuery || t('navigation.openSearch', 'Open search')}
          aria-keyshortcuts="/"
          aria-expanded={isSearchOpen}
          aria-controls={searchId}
          data-active={searchQuery.length > 0}
          onClick={() => {
            if (isSearchOpen) closeSearch()
            else focusSearch()
          }}
        >
          <Search className="h-5 w-5" />
          {searchQuery && (
            <span
              className="absolute top-1 right-1 h-2 w-2 rounded-full bg-accent-highlight"
              aria-hidden="true"
            />
          )}
        </button>

        <nav
          className="app-header-nav font-bold"
          aria-label={t('navigation.primary', 'Primary navigation')}
        >
          {navItems.map((item) =>
            item.external ? (
              <a
                key={item.href}
                href={item.href}
                target="_blank"
                rel="noopener noreferrer"
                className="nav-tab app-header-database"
                title={item.label}
              >
                <span>{item.label}</span>
              </a>
            ) : (
              <Link
                key={item.href}
                href={item.href}
                className={`nav-tab ${item.active ? 'active' : ''}`}
                aria-current={item.active ? 'page' : undefined}
              >
                {item.label}
              </Link>
            )
          )}
        </nav>
        <span className="app-header-current-page font-bold text-app-primary">
          {navItems.find((item) => item.active)?.label || 'UAC'}
        </span>

        <div className="app-header-actions flex items-center gap-2">
          <AchievementsPopover>
            <button
              type="button"
              aria-label={operatorLabel}
              title={operatorLabel}
              data-testid="operator-profile"
              className="flex shrink-0 items-center bg-app-hover rounded-md p-1 hover:bg-app-hover/80 transition-colors cursor-pointer"
            >
              <img
                src={rankImage(playerData?.rank ?? settings?.rank)}
                alt={t('navigation.avatar', 'Guy, Doom - Space Marine')}
                className="w-8 h-8 shrink-0 rounded"
              />
              <span className="app-header-operator-text text-left">
                <span className="block text-xs">Guy, Doom</span>
                <span className="block text-xs italic text-app-secondary">{operatorRank}</span>
              </span>
            </button>
          </AchievementsPopover>
          <NotificationsPopover>
            <button
              type="button"
              aria-label={t('navigation.notifications', 'Notifications')}
              className="relative w-8 h-8 shrink-0 bg-app-primary rounded flex items-center justify-center hover:bg-app-hover"
            >
              <Bell className="h-5 w-5" />
              {unreadCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 bg-destructive rounded-full border-2 border-app-primary" />
              )}
            </button>
          </NotificationsPopover>
          <button
            type="button"
            className="w-8 h-8 shrink-0 bg-app-primary rounded flex items-center justify-center hover:bg-app-hover"
            aria-label={t('navigation.settings', 'Settings')}
            onClick={openSettings}
          >
            <Settings className="h-5 w-5" />
          </button>
          <button
            type="button"
            className="w-8 h-8 shrink-0 bg-app-primary rounded flex items-center justify-center hover:bg-app-hover cursor-pointer"
            aria-label={t('navigation.menu', 'Open menu')}
            onClick={() => setIsDrawerOpen(true)}
          >
            <Menu className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Settings Dialog */}
      <SettingsDialog isOpen={isSettingsOpen} onClose={closeSettings} />

      {/* Keyboard Shortcuts Dialog */}
      <KeyboardShortcutsModal isOpen={isShortcutsOpen} onClose={() => setIsShortcutsOpen(false)} />

      {/* Hamburger Drawer */}
      <Sheet open={isDrawerOpen} onOpenChange={setIsDrawerOpen}>
        <SheetContent
          side="left"
          className="bg-app-secondary border-app text-app-primary w-80 overflow-y-auto"
        >
          <SheetHeader className="mb-6">
            <SheetTitle className="text-app-primary tracking-widest text-sm lowercase">
              {t('navigation.commandCenter', 'command_center')}
            </SheetTitle>
          </SheetHeader>

          <nav className="flex flex-col gap-2">
            {navItems.map((item) => {
              const Icon = item.icon
              return item.external ? (
                <SheetClose asChild key={item.href}>
                  <a
                    href={item.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-3 rounded px-4 h-12 text-app-primary hover:bg-app-hover"
                  >
                    <Icon className="h-5 w-5 shrink-0 text-app-muted" />
                    <span className="truncate">{item.label}</span>
                  </a>
                </SheetClose>
              ) : (
                <SheetClose asChild key={item.href}>
                  <Button
                    type="button"
                    variant="ghost"
                    className="justify-start gap-3 text-app-primary hover:bg-app-hover h-12 px-4"
                    aria-current={item.active ? 'page' : undefined}
                    onClick={() => {
                      setIsDrawerOpen(false)
                      setLocation(item.href)
                    }}
                  >
                    <Icon className="h-5 w-5 text-app-muted" />
                    <span>{item.label}</span>
                  </Button>
                </SheetClose>
              )
            })}
            <hr className="border-app my-2" />

            <SheetClose asChild>
              <Button
                variant="ghost"
                className="justify-start gap-3 text-app-primary hover:bg-app-hover h-12 px-4"
                onClick={() => {
                  setIsDrawerOpen(false)
                  setTimeout(() => setIsShortcutsOpen(true), 150)
                }}
              >
                <Keyboard className="h-5 w-5 text-app-muted" />
                <span>{t('navigation.shortcuts', 'Keyboard Shortcuts')}</span>
              </Button>
            </SheetClose>

            <SheetClose asChild>
              <Button
                variant="ghost"
                className="justify-start gap-3 text-app-primary hover:bg-app-hover h-12 px-4"
                onClick={() => {
                  setIsDrawerOpen(false)
                  setTimeout(() => window.dispatchEvent(new Event('show-update-modal')), 150)
                }}
              >
                <FileText className="h-5 w-5 text-app-muted" />
                <span>{t('navigation.releaseNotes', 'Release Notes')}</span>
              </Button>
            </SheetClose>

            <SheetClose asChild>
              <Button
                variant="ghost"
                className="justify-start gap-3 text-app-primary hover:bg-app-hover h-12 px-4"
                onClick={() => {
                  setIsDrawerOpen(false)
                  api.reenableFirstRun().catch((err: unknown) => log.error(err))
                  setTimeout(
                    () => window.dispatchEvent(new CustomEvent('uac:replay-onboarding')),
                    150
                  )
                }}
              >
                <GraduationCap className="h-5 w-5 text-app-muted" />
                <span>{t('navigation.tour', 'Guided Tour')}</span>
              </Button>
            </SheetClose>

            <hr className="border-app my-2" />

            <div className="px-4 py-3">
              <div className="flex items-center gap-3 mb-3">
                <Info className="h-5 w-5 text-app-muted" />
                <span className="text-sm font-semibold text-app-primary">
                  {t('navigation.about', 'About')}
                </span>
              </div>
              <div className="space-y-2 text-xs text-app-muted ml-8">
                <p>UAC Launch Control</p>
                <p className="font-mono">v{appVersion}</p>
                <p>Source port manager and mod launcher for Doom-engine games.</p>
                <div className="pt-2 flex flex-col gap-1">
                  <a
                    href="https://github.com/mikkelrask/uaclaunchcontrol"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-accent-highlight hover:underline"
                  >
                    GitHub Repository
                  </a>
                  <a
                    href="https://uac-soft.online"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-accent-highlight hover:underline"
                  >
                    uac-soft.online
                  </a>
                </div>
              </div>
            </div>
          </nav>
        </SheetContent>
      </Sheet>
    </header>
  )
}

export default Header

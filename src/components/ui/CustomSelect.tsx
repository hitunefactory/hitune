import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, Check, Search, X } from 'lucide-react'
import { cn } from '../../lib/utils'
import { useBackOverlay } from '../../hooks/useBackOverlay'

export interface CustomSelectOption<T extends string = string> {
  value: T
  label: string
  description?: string
  disabled?: boolean
}

interface CustomSelectProps<T extends string = string> {
  value: T
  onChange: (value: T) => void
  options: CustomSelectOption<T>[]
  placeholder?: string
  title?: string
  searchable?: boolean
  searchPlaceholder?: string
  disabled?: boolean
  className?: string
}

interface DesktopCoords {
  top?: number
  bottom?: number
  left: number
  width: number
  maxHeight: number
}

/**
 * Studio-themed replacement for native <select> elements so mobile (Android/iOS)
 * and desktop render consistent Kohinoor Bangla typography and dark-navy UI
 * instead of default OS spinner dialogs.
 */
export function CustomSelect<T extends string = string>({
  value,
  onChange,
  options,
  placeholder = 'নির্বাচন করুন...',
  title = 'অপশন নির্বাচন করুন',
  searchable,
  searchPlaceholder = 'খুঁজুন...',
  disabled = false,
  className,
}: CustomSelectProps<T>) {
  const [isOpen, setIsOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 640 : false
  )
  const [coords, setCoords] = useState<DesktopCoords>({ left: 0, width: 220, maxHeight: 280 })
  const [highlightedIndex, setHighlightedIndex] = useState<number>(-1)

  const triggerRef = useRef<HTMLButtonElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)

  const closeMenu = useCallback(() => {
    setIsOpen(false)
    setSearchQuery('')
  }, [])

  useBackOverlay(isOpen, closeMenu)

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value),
    [options, value]
  )

  const showSearch = searchable ?? options.length >= 8

  const filteredOptions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return options
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        (opt.description && opt.description.toLowerCase().includes(q))
    )
  }, [options, searchQuery])

  const computePosition = useCallback(() => {
    if (typeof window === 'undefined') return
    const mobile = window.innerWidth < 640
    setIsMobile(mobile)
    if (mobile || !triggerRef.current) return

    const rect = triggerRef.current.getBoundingClientRect()
    const viewportW = window.innerWidth
    const viewportH = window.innerHeight
    const spaceBelow = viewportH - rect.bottom - 12
    const spaceAbove = rect.top - 12

    const desiredWidth = Math.min(Math.max(rect.width, 210), viewportW - 16)
    const clampedLeft = Math.max(8, Math.min(rect.left, viewportW - desiredWidth - 8))

    const openUpward = spaceBelow < 210 && spaceAbove > spaceBelow
    if (openUpward) {
      setCoords({
        bottom: viewportH - rect.top + 6,
        left: clampedLeft,
        width: desiredWidth,
        maxHeight: Math.min(300, Math.max(160, spaceAbove - 8)),
      })
    } else {
      setCoords({
        top: rect.bottom + 6,
        left: clampedLeft,
        width: desiredWidth,
        maxHeight: Math.min(300, Math.max(160, spaceBelow - 8)),
      })
    }
  }, [])

  const openMenu = () => {
    if (disabled) return
    computePosition()
    const currentIdx = options.findIndex((o) => o.value === value)
    setHighlightedIndex(currentIdx >= 0 ? currentIdx : 0)
    setSearchQuery('')
    setIsOpen(true)
  }

  useEffect(() => {
    if (!isOpen) return
    const onResize = () => computePosition()
    window.addEventListener('resize', onResize)
    if (showSearch && !isMobile) {
      window.setTimeout(() => searchInputRef.current?.focus(), 20)
    }
    return () => window.removeEventListener('resize', onResize)
  }, [isOpen, computePosition, showSearch, isMobile])

  useEffect(() => {
    if (!isOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        closeMenu()
        triggerRef.current?.focus()
        return
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setHighlightedIndex((prev) =>
          filteredOptions.length === 0 ? -1 : (prev + 1) % filteredOptions.length
        )
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setHighlightedIndex((prev) =>
          filteredOptions.length === 0
            ? -1
            : (prev - 1 + filteredOptions.length) % filteredOptions.length
        )
        return
      }
      if (e.key === 'Enter' && highlightedIndex >= 0 && filteredOptions[highlightedIndex]) {
        const picked = filteredOptions[highlightedIndex]
        if (!picked.disabled) {
          e.preventDefault()
          onChange(picked.value)
          closeMenu()
          triggerRef.current?.focus()
        }
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, filteredOptions, highlightedIndex, onChange, closeMenu])

  const handleSelect = (opt: CustomSelectOption<T>) => {
    if (opt.disabled) return
    onChange(opt.value)
    closeMenu()
  }

  const optionsListMarkup = (
    <>
      {showSearch && (
        <div className="p-2.5 border-b border-slate-800/80 bg-[#0b1120]/70 shrink-0">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value)
                setHighlightedIndex(0)
              }}
              placeholder={searchPlaceholder}
              className="w-full pl-8 pr-7 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-1 focus:ring-blue-500 font-sans"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      <div
        className={cn(
          'overflow-y-auto p-1.5 font-sans',
          isMobile ? 'divide-y divide-slate-800/50 pb-5' : 'space-y-0.5'
        )}
        style={!isMobile ? { maxHeight: coords.maxHeight } : undefined}
      >
        {filteredOptions.length === 0 ? (
          <div className="py-6 px-3 text-center text-xs text-slate-400">
            কোনো ফলাফল পাওয়া যায়নি
          </div>
        ) : (
          filteredOptions.map((opt, idx) => {
            const isSelected = opt.value === value
            const isHighlighted = idx === highlightedIndex

            return (
              <button
                key={`${opt.value}-${idx}`}
                type="button"
                disabled={opt.disabled}
                onClick={() => handleSelect(opt)}
                className={cn(
                  'w-full flex items-center justify-between gap-3 text-left transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed',
                  isMobile ? 'px-3.5 py-3 rounded-xl' : 'px-3 py-2 rounded-xl',
                  isSelected
                    ? 'bg-blue-600/20 text-blue-300 font-semibold border border-blue-500/30'
                    : isHighlighted
                    ? 'bg-slate-800/80 text-white border border-transparent'
                    : 'text-slate-200 hover:bg-slate-800/70 hover:text-white border border-transparent'
                )}
              >
                <div className="min-w-0 flex-1">
                  <div className={cn('leading-snug', isMobile ? 'text-sm' : 'text-xs')}>
                    {opt.label}
                  </div>
                  {opt.description && (
                    <div
                      className={cn(
                        'mt-0.5 leading-snug',
                        isMobile ? 'text-xs' : 'text-[11px]',
                        isSelected ? 'text-amber-300' : 'text-amber-400/90'
                      )}
                    >
                      {opt.description}
                    </div>
                  )}
                </div>

                {isSelected && (
                  <span className="h-5 w-5 rounded-full bg-blue-500/20 text-blue-400 flex items-center justify-center shrink-0">
                    <Check className="h-3.5 w-3.5" />
                  </span>
                )}
              </button>
            )
          })
        )}
      </div>
    </>
  )

  const menuPortal =
    isOpen &&
    typeof document !== 'undefined' &&
    createPortal(
      isMobile ? (
        <div
          className="fixed inset-0 z-[10060] bg-black/75 backdrop-blur-sm flex items-end justify-center font-sans"
          onClick={closeMenu}
        >
          <div
            className="w-full max-w-lg bg-[#0f172a] border-t border-slate-700/80 rounded-t-3xl shadow-2xl shadow-black/90 overflow-hidden flex flex-col max-h-[78dvh] animate-in fade-in slide-in-from-bottom-4 duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Mobile Sheet Handle & Title */}
            <div className="pt-2.5 px-4 pb-3 border-b border-slate-800/80 bg-[#0b1120] shrink-0">
              <div className="w-10 h-1 rounded-full bg-slate-700 mx-auto mb-2.5" />
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-bold text-white truncate">{title}</span>
                <button
                  type="button"
                  onClick={closeMenu}
                  className="p-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {optionsListMarkup}
          </div>
        </div>
      ) : (
        <div
          className="fixed inset-0 z-[10059] bg-transparent"
          onClick={closeMenu}
        >
          <div
            style={{
              top: coords.top,
              bottom: coords.bottom,
              left: coords.left,
              width: coords.width,
            }}
            onClick={(e) => e.stopPropagation()}
            className="fixed z-[10060] bg-[#0f172a] border border-slate-700/80 rounded-2xl shadow-2xl shadow-black/90 overflow-hidden flex flex-col animate-in fade-in zoom-in-95 duration-100 font-sans"
          >
            {optionsListMarkup}
          </div>
        </div>
      ),
      document.body
    )

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        onClick={() => (isOpen ? closeMenu() : openMenu())}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        className={cn(
          'w-full flex items-center justify-between gap-2 px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-200 hover:border-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:border-blue-500 transition text-left cursor-pointer disabled:opacity-50 font-sans',
          isOpen && 'border-blue-500 ring-2 ring-blue-500/30',
          className
        )}
      >
        <span className={cn('truncate flex-1', !selectedOption && 'text-slate-500')}>
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <ChevronDown
          className={cn(
            'h-3.5 w-3.5 text-slate-400 shrink-0 transition-transform duration-150',
            isOpen && 'rotate-180 text-blue-400'
          )}
        />
      </button>

      {menuPortal}
    </>
  )
}

"use client"

import * as React from "react"
import { toast } from "@/hooks/use-toast"

type Field = HTMLInputElement | HTMLTextAreaElement
const isField = (el: EventTarget): el is Field =>
  el instanceof HTMLTextAreaElement
  || (el instanceof HTMLInputElement && !["checkbox", "radio", "file", "button", "submit", "search"].includes(el.type))

type Handlers = {
  onFocusCapture?: React.FocusEventHandler<HTMLDivElement>
  onInteractOutside?: (e: any) => void
  onEscapeKeyDown?: (e: KeyboardEvent) => void
}

/**
 * For dialogs you type into: a stray click outside the box, or Escape, used to
 * close it and throw away everything typed. Once something has been typed
 * those no longer close it; Cancel, Close and saving still do.
 */
export function useKeepInput(enabled: boolean, props: Handlers): Handlers {
  const start = React.useRef(new Map<Field, string>())
  if (!enabled) return {}
  const typed = () => [...start.current].some(([el, value]) => el.value !== value)
  const hold = (e: Event) => {
    if (!typed()) return
    e.preventDefault()
    toast({ title: "Not saved yet", description: "Save it, or use Cancel to discard what you typed." })
  }
  return {
    onFocusCapture: e => {
      if (isField(e.target) && !start.current.has(e.target)) start.current.set(e.target, e.target.value)
      props.onFocusCapture?.(e)
    },
    onInteractOutside: e => {
      props.onInteractOutside?.(e)
      if (!e.defaultPrevented) hold(e)
    },
    onEscapeKeyDown: e => {
      props.onEscapeKeyDown?.(e)
      if (!e.defaultPrevented) hold(e)
    },
  }
}

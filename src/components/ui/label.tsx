"use client"

import * as React from "react"
import * as LabelPrimitive from "@radix-ui/react-label"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

const labelVariants = cva(
  "text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70"
)

const CONTROL = "input:not([type=hidden]), textarea, select, button[role=combobox], button[role=switch], button[role=checkbox]"

/**
 * Most forms write <Label>Name</Label><Input/> without htmlFor, which leaves the
 * field unnamed for screen readers and makes the label unclickable. This links
 * the label to the field that follows it, stopping at the next label so a field
 * is never given someone else's name. An explicit htmlFor always wins.
 */
function linkToNextControl(label: HTMLLabelElement, fallbackId: string) {
  if (label.querySelector(CONTROL)) return
  let from: Element = label
  for (let depth = 0; depth < 2; depth++) {
    const after = Array.from(from.parentElement?.children ?? [])
    for (const el of after.slice(after.indexOf(from) + 1)) {
      if (el.matches("label") || el.querySelector("label")) return
      const control = el.matches(CONTROL) ? el : el.querySelector(CONTROL)
      if (!control) continue
      if (!control.id) control.id = fallbackId
      label.htmlFor = control.id
      return
    }
    if (!from.parentElement || from.parentElement.matches("form, [role=dialog]")) return
    from = from.parentElement
  }
}

const Label = React.forwardRef<
  React.ElementRef<typeof LabelPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof LabelPrimitive.Root> &
    VariantProps<typeof labelVariants>
>(({ className, ...props }, ref) => {
  const own = React.useRef<HTMLLabelElement | null>(null)
  const id = React.useId()
  React.useEffect(() => {
    if (own.current && !props.htmlFor) linkToNextControl(own.current, `field-${id}`)
  })
  return (
    <LabelPrimitive.Root
      ref={node => {
        own.current = node
        if (typeof ref === "function") ref(node)
        else if (ref) ref.current = node
      }}
      className={cn(labelVariants(), className)}
      {...props}
    />
  )
})
Label.displayName = LabelPrimitive.Root.displayName

export { Label }

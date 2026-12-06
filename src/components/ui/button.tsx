import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { Slot } from "radix-ui"

import { cn } from "@/lib/utils"

/**
 * lut's buttons: `variant` is the form and `tint` the colour: each form reads its own `--tint-*`
 * variables and each tint sets all of them. Icon squares shrink 1 px on a side with an odd-sized icon (`data-odd`).
 */
const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-md border border-transparent bg-clip-padding text-xs whitespace-nowrap transition-colors outline-none select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-40 aria-disabled:cursor-default aria-disabled:opacity-40 aria-invalid:border-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5",
  {
    variants: {
      variant: {
        solid: "bg-(--tint-solid-bg) font-medium text-(--tint-solid-fg) hover:brightness-106",
        outline:
          "border-(--tint-outline-border) bg-transparent text-(--tint-outline-fg) hover:bg-accent aria-expanded:bg-accent",
        "outline-subtle":
          "border-border bg-transparent text-(--tint-outline-fg) hover:bg-accent aria-expanded:bg-accent",
        ghost:
          "text-(--tint-ghost-fg) hover:bg-(--tint-ghost-bg-hover) hover:text-(--tint-ghost-fg-hover) aria-expanded:bg-(--tint-ghost-bg-hover) aria-expanded:text-(--tint-ghost-fg-hover)",
        rail:
          "text-(--tint-ghost-fg) hover:bg-(--tint-ghost-bg-hover) hover:text-(--tint-ghost-fg-hover) aria-[current]:bg-(--tint-ghost-bg-hover) aria-[current]:text-(--tint-ghost-fg-hover) aria-pressed:bg-(--tint-ghost-bg-hover) aria-pressed:text-(--tint-ghost-fg-hover)",
        "outline-hover":
          "text-(--tint-ghost-fg) hover:border-(--tint-outline-border) aria-pressed:border-primary aria-pressed:text-(--tint-ghost-fg-hover)",
        link: "text-(--tint-link-fg) underline underline-offset-2 hover:text-(--tint-link-fg-hover)",
        dashed:
          "border-dashed border-muted-foreground/30 text-(--tint-ghost-fg) hover:bg-(--tint-ghost-bg-hover) hover:text-(--tint-ghost-fg-hover)",
      },
      tint: {
        default:
          "[--tint-solid-bg:var(--color-primary)] [--tint-solid-fg:var(--color-primary-foreground)] [--tint-ghost-fg:var(--color-muted-foreground)] [--tint-ghost-fg-hover:var(--color-foreground)] [--tint-ghost-bg-hover:var(--color-accent)] [--tint-outline-border:color-mix(in_oklab,var(--color-muted-foreground)_75%,transparent)] [--tint-outline-fg:var(--color-foreground)] [--tint-link-fg:var(--color-primary)] [--tint-link-fg-hover:var(--color-foreground)]",
        secondary:
          "[--tint-solid-bg:var(--color-secondary)] [--tint-solid-fg:var(--color-secondary-foreground)] [--tint-ghost-fg:var(--color-muted-foreground)] [--tint-ghost-fg-hover:var(--color-foreground)] [--tint-ghost-bg-hover:var(--color-accent)] [--tint-outline-border:color-mix(in_oklab,var(--color-muted-foreground)_75%,transparent)] [--tint-outline-fg:var(--color-foreground)] [--tint-link-fg:var(--color-primary)] [--tint-link-fg-hover:var(--color-foreground)]",
        destructive:
          "[--tint-solid-bg:var(--color-destructive)] [--tint-solid-fg:white] [--tint-ghost-fg:var(--color-destructive)] [--tint-ghost-fg-hover:var(--color-destructive)] [--tint-ghost-bg-hover:var(--color-accent)] [--tint-outline-border:var(--color-destructive)] [--tint-outline-fg:var(--color-destructive)] [--tint-link-fg:var(--color-destructive)] [--tint-link-fg-hover:var(--color-destructive)]",
      },
      size: {
        xl: "h-11 gap-2.5 rounded-lg px-3 text-[13px] [&_svg:not([class*='size-'])]:size-4",
        lg: "h-7.5 gap-1.5 px-3.5 text-[13px]",
        default: "h-7 gap-1.5 px-2.5",
        sm: "h-6.5 gap-1.5 px-2",
        xs: "h-5 gap-1 rounded-sm px-1.5 text-[11px] [&_svg:not([class*='size-'])]:size-3",
        icon: "size-7 has-[svg[data-odd*=x]]:w-6.75 has-[svg[data-odd*=y]]:h-6.75",
        "icon-sm": "size-6 has-[svg[data-odd*=x]]:w-5.75 has-[svg[data-odd*=y]]:h-5.75",
        "icon-xs":
          "size-5 rounded-sm has-[svg[data-odd*=x]]:w-4.75 has-[svg[data-odd*=y]]:h-4.75 [&_svg:not([class*='size-'])]:size-3",
        "icon-2xs":
          "size-3.5 rounded-sm has-[svg[data-odd*=x]]:w-3.25 has-[svg[data-odd*=y]]:h-3.25 [&_svg:not([class*='size-'])]:size-2.5",
        keys: "h-7 gap-1 px-1",
        inline: "gap-1 rounded-sm border-0 p-0 align-baseline text-[length:inherit] leading-[inherit]",
      },
    },
    defaultVariants: {
      variant: "solid",
      tint: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "solid",
  tint = "default",
  size = "default",
  asChild = false,
  type,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot.Root : "button"

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      // An action, not a form submit unless it says so: Enter in a form field must not press the first button.
      type={asChild ? type : (type ?? "button")}
      className={cn(buttonVariants({ variant, tint, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }

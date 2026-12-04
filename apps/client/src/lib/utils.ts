import { clsx, type ClassValue } from "clsx"
import { extendTailwindMerge } from "tailwind-merge"
import { shadows, radius, gradients } from "@/design-system/tokens.json"

// Teach tailwind-merge the design-system scales from tailwind.config.cjs. Without this it
// reads `text-body-sm` as a color and drops it next to `text-text-primary`, and it can't
// tell that `p-sm` should replace `p-md-2` or `shadow-control` should replace `shadow-sm`.
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      spacing: ["xxs", "xs", "sm", "md", "md-2", "lg", "lg-2", "lg-3", "xl", "xxl", "xxxl", "xxxxl", "xxxxxl"],
      borderRadius: Object.keys(radius),
    },
    classGroups: {
      "font-size": [{ text: ["body-xs", "body-sm", "body-md", "heading-md"] }],
      shadow: [{ shadow: Object.keys(shadows) }],
      // bg-gradient-primary is a background image, not a color: it must not replace bg-transparent.
      "bg-image": [{ bg: Object.keys(gradients).filter((k) => !k.startsWith("$")).map((k) => `gradient-${k}`) }],
    },
  },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

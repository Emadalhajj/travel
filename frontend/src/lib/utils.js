import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";

// Shared by shadcn/ui source components to merge conditional Tailwind classes.
export function cn(...inputs) {
  return twMerge(clsx(inputs));
}

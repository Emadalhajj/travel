/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./src/**/*.{js,jsx,ts,tsx}",
  ],

  theme: {
    extend: {
      colors: {
        // shadcn semantic utilities, mapped to the existing DS-01 token source.
        background: "rgb(var(--color-surface-muted) / <alpha-value>)",
        foreground: "rgb(var(--color-text) / <alpha-value>)",
        card: {
          DEFAULT: "rgb(var(--color-surface) / <alpha-value>)",
          foreground: "rgb(var(--color-text) / <alpha-value>)",
        },
        popover: {
          DEFAULT: "rgb(var(--color-surface) / <alpha-value>)",
          foreground: "rgb(var(--color-text) / <alpha-value>)",
        },
        secondary: {
          DEFAULT: "rgb(var(--color-surface-muted) / <alpha-value>)",
          foreground: "rgb(var(--color-text) / <alpha-value>)",
        },
        muted: {
          DEFAULT: "rgb(var(--color-surface-muted) / <alpha-value>)",
          foreground: "rgb(var(--color-text-muted) / <alpha-value>)",
        },
        accent: {
          DEFAULT: "rgb(var(--color-primary-soft) / <alpha-value>)",
          foreground: "rgb(var(--color-text) / <alpha-value>)",
        },
        destructive: {
          DEFAULT: "rgb(var(--color-danger) / <alpha-value>)",
          foreground: "rgb(var(--color-surface) / <alpha-value>)",
        },
        border: "rgb(var(--color-border) / <alpha-value>)",
        input: "rgb(var(--color-border) / <alpha-value>)",
        ring: "rgb(var(--color-focus) / <alpha-value>)",
        primary: {
          DEFAULT: "rgb(var(--color-primary) / <alpha-value>)",
          hover: "rgb(var(--color-primary-hover) / <alpha-value>)",
          soft: "rgb(var(--color-primary-soft) / <alpha-value>)",
        },

        surface: {
          DEFAULT: "rgb(var(--color-surface) / <alpha-value>)",
          muted: "rgb(var(--color-surface-muted) / <alpha-value>)",
        },

        content: {
          DEFAULT: "rgb(var(--color-text) / <alpha-value>)",
          muted: "rgb(var(--color-text-muted) / <alpha-value>)",
          subtle: "rgb(var(--color-text-subtle) / <alpha-value>)",
        },

        line: {
          DEFAULT: "rgb(var(--color-border) / <alpha-value>)",
          strong: "rgb(var(--color-border-strong) / <alpha-value>)",
        },

        success: {
          DEFAULT: "rgb(var(--color-success) / <alpha-value>)",
          soft: "rgb(var(--color-success-soft) / <alpha-value>)",
        },

        warning: {
          DEFAULT: "rgb(var(--color-warning) / <alpha-value>)",
          soft: "rgb(var(--color-warning-soft) / <alpha-value>)",
        },

        danger: {
          DEFAULT: "rgb(var(--color-danger) / <alpha-value>)",
          soft: "rgb(var(--color-danger-soft) / <alpha-value>)",
        },

        info: {
          DEFAULT: "rgb(var(--color-info) / <alpha-value>)",
          soft: "rgb(var(--color-info-soft) / <alpha-value>)",
        },

        focus: "rgb(var(--color-focus) / <alpha-value>)",
        disabled: {
          DEFAULT: "rgb(var(--color-disabled) / <alpha-value>)",
          content: "rgb(var(--color-disabled-content) / <alpha-value>)",
        },
        overlay: "rgb(var(--color-overlay) / <alpha-value>)",
      },

      borderRadius: {
        sm: "var(--radius-app-sm)",
        md: "var(--radius-app)",
        lg: "var(--radius-app-lg)",
        "app-sm": "var(--radius-app-sm)",
        app: "var(--radius-app)",
        "app-lg": "var(--radius-app-lg)",
        button: "var(--radius-button)",
      },

      boxShadow: {
        app: "var(--shadow-app)",
        "app-md": "var(--shadow-app-md)",
        "app-lg": "var(--shadow-app-lg)",
      },

      spacing: {
        "app-1": "var(--space-1)",
        "app-2": "var(--space-2)",
        "app-3": "var(--space-3)",
        "app-4": "var(--space-4)",
        "app-5": "var(--space-5)",
        "app-6": "var(--space-6)",
        "app-8": "var(--space-8)",
      },

      height: {
        input: "var(--height-input)",
        button: "var(--height-button)",
      },

      fontFamily: {
        sans: "var(--font-sans)",
        arabic: "var(--font-sans-ar)",
        english: "var(--font-sans-en)",
        mono: "var(--font-mono)",
      },

      lineHeight: {
        body: "var(--line-height-body)",
        heading: "var(--line-height-heading)",
      },

      zIndex: {
        dropdown: "var(--z-dropdown)",
        sticky: "var(--z-sticky)",
        overlay: "var(--z-overlay)",
        modal: "var(--z-modal)",
        tooltip: "var(--z-tooltip)",
        toast: "var(--z-toast)",
      },

      transitionDuration: {
        fast: "var(--duration-fast)",
        base: "var(--duration-base)",
        slow: "var(--duration-slow)",
      },

      transitionTimingFunction: {
        standard: "var(--ease-standard)",
      },

      maxWidth: {
        app: "var(--layout-max-width)",
      },
    },
  },

  plugins: [],
};

// /** @type {import('tailwindcss').Config} */
// export default {
//   content: [
//     "./src/**/*.{js,jsx,ts,tsx}",
//   ],
//   theme: {
//     extend: {},
//   },
//   plugins: [],
// };

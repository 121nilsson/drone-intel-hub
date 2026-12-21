import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";
import { buttonBase, buttonLooks, buttonSizes } from "@/shared/ui/button-class";

const buttonVariants = cva(
  [
    buttonBase,
    "gap-1.5 whitespace-nowrap [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  ],
  {
    variants: {
      variant: {
        default: buttonLooks.primary,
        destructive: buttonLooks.danger,
        outline: buttonLooks.ghost,
        secondary: "bg-selected text-foreground hover:bg-secondary",
        ghost: buttonLooks.quiet,
        link: buttonLooks.link,
      },
      size: {
        default: buttonSizes.md,
        sm: buttonSizes.sm,
        lg: "h-10 px-6 text-sm pointer-coarse:h-11",
        icon: buttonSizes.icon,
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props} />
    );
  },
);
Button.displayName = "Button";

export { Button, buttonVariants };

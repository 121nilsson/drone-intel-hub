import * as React from "react";

import { cn } from "@/lib/utils";
import { formControlClass } from "@/shared/ui/fields";

const Textarea = React.forwardRef<HTMLTextAreaElement, React.ComponentProps<"textarea">>(
  ({ className, ...props }, ref) => {
    return (
      <textarea
        className={cn(
          formControlClass,
          "flex min-h-[60px] w-full py-2 pointer-coarse:min-h-[60px]",
          className,
        )}
        ref={ref}
        {...props}
      />
    );
  },
);
Textarea.displayName = "Textarea";

export { Textarea };

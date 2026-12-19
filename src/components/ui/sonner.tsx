import { Toaster as Sonner } from "sonner";

type ToasterProps = React.ComponentProps<typeof Sonner>;

const Toaster = ({ style, ...props }: ToasterProps) => {
  return (
    <Sonner
      className="font-sans!"
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-border": "var(--input)",
          "--normal-text": "var(--popover-foreground)",
          "--border-radius": "var(--radius)",
          ...style,
        } as React.CSSProperties
      }
      toastOptions={{
        classNames: {
          toast: "shadow-lg!",
          description: "text-muted-foreground!",
          actionButton: "bg-primary! text-primary-foreground! hover:bg-primary-hover!",
          cancelButton: "bg-muted! text-muted-foreground! hover:bg-secondary!",
        },
      }}
      {...props}
    />
  );
};

export { Toaster };

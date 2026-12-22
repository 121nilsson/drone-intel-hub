import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from "@/components/ui/accordion";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogContent,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogCancel,
  AlertDialogAction,
} from "@/components/ui/alert-dialog";
import { AspectRatio } from "@/components/ui/aspect-ratio";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import {
  Breadcrumb,
  BreadcrumbList,
  BreadcrumbItem,
  BreadcrumbPage,
  BreadcrumbSeparator,
  BreadcrumbLink,
} from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import {
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselPrevious,
  CarouselNext,
} from "@/components/ui/carousel";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "@/components/ui/collapsible";
import {
  Command,
  CommandInput,
  CommandList,
  CommandItem,
  CommandEmpty,
} from "@/components/ui/command";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  Dialog,
  DialogTrigger,
  DialogTitle,
  DialogDescription,
  DialogContent,
} from "@/components/ui/dialog";
import {
  Drawer,
  DrawerTrigger,
  DrawerContent,
  DrawerTitle,
  DrawerDescription,
  DrawerClose,
} from "@/components/ui/drawer";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { Input } from "@/components/ui/input";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { Label } from "@/components/ui/label";
import {
  Menubar,
  MenubarMenu,
  MenubarTrigger,
  MenubarContent,
  MenubarItem,
} from "@/components/ui/menubar";
import {
  NavigationMenu,
  NavigationMenuList,
  NavigationMenuItem,
  NavigationMenuLink,
} from "@/components/ui/navigation-menu";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { ResizablePanelGroup, ResizablePanel, ResizableHandle } from "@/components/ui/resizable";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetTrigger,
  SheetContent,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import {
  SidebarContent,
  SidebarGroup,
  SidebarMenu,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { Toggle } from "@/components/ui/toggle";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipProvider, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
import { lazy, Suspense } from "react";
import { toast } from "sonner";
import type { Example } from "./examples";
import { SampleForm, Pages, Range } from "./library-controls";

// eslint-disable-next-line react-refresh/only-export-components -- the file exports example data
const SampleChart = lazy(() => import("./sample-chart"));
const wrap = "flex flex-wrap items-center gap-3";
const action = () => toast("Example selected");

export const library: Example[] = [
  [
    "Button",
    "Default, destructive, outline, secondary, ghost and link.",
    <div className={wrap}>
      {(["default", "destructive", "outline", "secondary", "ghost", "link"] as const).map((v) => (
        <Button variant={v} key={v} onClick={action}>
          {v}
        </Button>
      ))}
    </div>,
  ],
  [
    "Badge · Avatar",
    "Text badges and avatar fallback.",
    <div className={wrap}>
      <Avatar>
        <AvatarFallback>AB</AvatarFallback>
      </Avatar>
      {(["default", "secondary", "destructive", "outline"] as const).map((v) => (
        <Badge key={v} variant={v}>
          {v}
        </Badge>
      ))}
    </div>,
  ],
  [
    "Alert",
    "Default and destructive messages.",
    <>
      {(["default", "destructive"] as const).map((v) => (
        <Alert key={v} variant={v}>
          <AlertTitle>{v === "default" ? "Ready" : "Connection lost"}</AlertTitle>
          <AlertDescription>
            {v === "default" ? "The preview is available." : "Check the connection and try again."}
          </AlertDescription>
        </Alert>
      ))}
    </>,
  ],
  [
    "Card · Separator · Skeleton",
    "Content and placeholder states.",
    <Card>
      <CardHeader>
        <CardTitle>Example record</CardTitle>
        <CardDescription>One source</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <Separator />
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-4 w-1/2" />
      </CardContent>
    </Card>,
  ],
  [
    "Label · Input · Textarea · Select",
    "Form fields with a custom select menu.",
    <>
      <Label htmlFor="example-title">Title</Label>
      <Input id="example-title" placeholder="Title" />
      <Textarea aria-label="Example description" placeholder="Description" />
      <Select defaultValue="all">
        <SelectTrigger aria-label="Scope">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All sources</SelectItem>
          <SelectItem value="web">Web only</SelectItem>
        </SelectContent>
      </Select>
    </>,
  ],
  ["Form", "Submit an empty field to see validation.", <SampleForm />],
  [
    "InputOTP",
    "Four sample characters. Use dummy data only.",
    <InputOTP aria-label="Sample digits" autoComplete="off" maxLength={4}>
      <InputOTPGroup>
        {[0, 1, 2, 3].map((i) => (
          <InputOTPSlot key={i} index={i} />
        ))}
      </InputOTPGroup>
    </InputOTP>,
  ],
  [
    "Checkbox · RadioGroup",
    "Independent and exclusive choices.",
    <>
      <label className={wrap}>
        <Checkbox defaultChecked />
        Include archived entries
      </label>
      <RadioGroup aria-label="Example period" defaultValue="day">
        {["day", "week"].map((v) => (
          <label key={v} className={wrap}>
            <RadioGroupItem value={v} />
            {v}
          </label>
        ))}
      </RadioGroup>
    </>,
  ],
  [
    "Toggle · ToggleGroup",
    "Standalone and grouped options.",
    <div className={wrap}>
      <Toggle variant="outline">Pinned</Toggle>
      <ToggleGroup type="single" defaultValue="a">
        <ToggleGroupItem value="a">List</ToggleGroupItem>
        <ToggleGroupItem value="b">Grid</ToggleGroupItem>
      </ToggleGroup>
    </div>,
  ],
  ["Slider · Progress", "Drag to update both controls.", <Range />],
  [
    "Accordion · Collapsible",
    "Expand a section or toggle extra detail.",
    <>
      <Accordion type="single" collapsible>
        {["Overview", "History"].map((v) => (
          <AccordionItem value={v} key={v}>
            <AccordionTrigger>{v}</AccordionTrigger>
            <AccordionContent>Sample {v.toLowerCase()} content.</AccordionContent>
          </AccordionItem>
        ))}
      </Accordion>
      <Collapsible>
        <CollapsibleTrigger asChild>
          <Button variant="outline">Toggle details</Button>
        </CollapsibleTrigger>
        <CollapsibleContent>Extra details</CollapsibleContent>
      </Collapsible>
    </>,
  ],
  [
    "Dialog · AlertDialog",
    "Search uses a dialog. Confirmation here has no side effects.",
    <div className={wrap}>
      <Dialog>
        <DialogTrigger asChild>
          <Button>Open dialog</Button>
        </DialogTrigger>
        <DialogContent>
          <DialogTitle>Example dialog</DialogTitle>
          <DialogDescription>Press Escape to close.</DialogDescription>
        </DialogContent>
      </Dialog>
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button variant="outline">Confirm action</Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogTitle>Continue?</AlertDialogTitle>
          <AlertDialogDescription>This is a preview.</AlertDialogDescription>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={action}>Continue</AlertDialogAction>
        </AlertDialogContent>
      </AlertDialog>
    </div>,
  ],
  [
    "Sheet · Drawer",
    "Side and bottom overlays.",
    <div className={wrap}>
      <Sheet>
        <SheetTrigger asChild>
          <Button>Open sheet</Button>
        </SheetTrigger>
        <SheetContent>
          <SheetTitle>Filters</SheetTitle>
          <SheetDescription>Choose a category.</SheetDescription>
        </SheetContent>
      </Sheet>
      <Drawer>
        <DrawerTrigger asChild>
          <Button variant="outline">Open drawer</Button>
        </DrawerTrigger>
        <DrawerContent className="p-6">
          <DrawerTitle>Options</DrawerTitle>
          <DrawerDescription>Example drawer</DrawerDescription>
          <DrawerClose asChild>
            <Button>Close</Button>
          </DrawerClose>
        </DrawerContent>
      </Drawer>
    </div>,
  ],
  [
    "Tooltip · HoverCard · Popover",
    "Hover, focus or click to reveal supporting text.",
    <div className={wrap}>
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="outline">Tooltip</Button>
          </TooltipTrigger>
          <TooltipContent>Additional context</TooltipContent>
        </Tooltip>
      </TooltipProvider>
      <HoverCard>
        <HoverCardTrigger asChild>
          <Button variant="outline">Hover card</Button>
        </HoverCardTrigger>
        <HoverCardContent>Source details</HoverCardContent>
      </HoverCard>
      <Popover>
        <PopoverTrigger asChild>
          <Button>Popover</Button>
        </PopoverTrigger>
        <PopoverContent>Quick actions</PopoverContent>
      </Popover>
    </div>,
  ],
  [
    "DropdownMenu · ContextMenu · Menubar",
    "Open the menu or right-click the outlined area.",
    <div className={wrap}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button>Actions</Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onSelect={action}>Inspect</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ContextMenu>
        <ContextMenuTrigger className="inline-flex min-h-(--button-height) items-center rounded-md border border-dashed px-3">
          Right-click here
        </ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuItem onSelect={action}>Inspect</ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      <Menubar>
        <MenubarMenu>
          <MenubarTrigger>File</MenubarTrigger>
          <MenubarContent>
            <MenubarItem onSelect={action}>Preview</MenubarItem>
          </MenubarContent>
        </MenubarMenu>
      </Menubar>
    </div>,
  ],
  [
    "Command",
    "Filter sample commands.",
    <Dialog>
      <DialogTrigger asChild>
        <Button>Open command menu</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogTitle>Commands</DialogTitle>
        <DialogDescription>Filter sample actions.</DialogDescription>
        <Command label="Find an action" className="border">
          <CommandInput placeholder="Find an action…" />
          <CommandList>
            <CommandEmpty>No matches</CommandEmpty>
            {["Inspect", "Compare", "Export"].map((s) => (
              <CommandItem key={s} onSelect={action}>
                {s}
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>,
  ],
  [
    "Breadcrumb · NavigationMenu",
    "Hierarchy and flat links.",
    <>
      <Breadcrumb>
        <BreadcrumbList>
          <BreadcrumbItem>
            <BreadcrumbLink href="/settings">Settings</BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem>
            <BreadcrumbPage>Design system</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>
      <NavigationMenu>
        <NavigationMenuList>
          {["Catalog", "Sources"].map((s) => (
            <NavigationMenuItem key={s}>
              <NavigationMenuLink href={"/" + s.toLowerCase()} className="px-3 text-primary">
                {s}
              </NavigationMenuLink>
            </NavigationMenuItem>
          ))}
        </NavigationMenuList>
      </NavigationMenu>
    </>,
  ],
  [
    "Pagination · Table",
    "Choose an active page. The table shows a fixed sample.",
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Source</TableHead>
            <TableHead>Reports</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell>Weekly digest</TableCell>
            <TableCell>24</TableCell>
          </TableRow>
        </TableBody>
      </Table>
      <Pages />
    </>,
  ],
  [
    "Sidebar · ScrollArea",
    "Sidebar content in a scrollable frame.",
    <ScrollArea className="h-36 rounded-md border">
      <SidebarContent>
        <SidebarGroup>
          <SidebarMenu>
            {["Overview", "Sources", "Catalog", "Analytics", "Settings"].map((s) => (
              <SidebarMenuItem key={s}>
                <a
                  className="block rounded-md p-2 hover:bg-muted"
                  href={s === "Overview" ? "/" : "/" + s.toLowerCase()}
                >
                  {s}
                </a>
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </SidebarGroup>
      </SidebarContent>
    </ScrollArea>,
  ],
  [
    "Resizable",
    "Drag the dividing line.",
    <div className="h-28">
      <ResizablePanelGroup orientation="horizontal">
        <ResizablePanel className="bg-muted p-3">List</ResizablePanel>
        <ResizableHandle withHandle />
        <ResizablePanel className="bg-secondary p-3">Detail</ResizablePanel>
      </ResizablePanelGroup>
    </div>,
  ],
  [
    "Carousel · AspectRatio",
    "Browse three widescreen slides.",
    <Carousel className="mx-12">
      {/* Keep arrow buttons inside the preview. */}
      <CarouselContent>
        {["One", "Two", "Three"].map((s) => (
          <CarouselItem key={s}>
            <AspectRatio ratio={16 / 9}>
              <div className="grid h-full place-items-center rounded-lg bg-selected">{s}</div>
            </AspectRatio>
          </CarouselItem>
        ))}
      </CarouselContent>
      <CarouselPrevious />
      <CarouselNext />
    </Carousel>,
  ],
  [
    "Calendar",
    "Single date selection.",
    <div className="overflow-auto">
      <Calendar mode="single" defaultMonth={new Date(2025, 2, 1)} />
    </div>,
  ],
  [
    "Chart",
    "Recharts container using the primary theme color.",
    <Suspense fallback="Loading chart…">
      <SampleChart />
    </Suspense>,
  ],
];

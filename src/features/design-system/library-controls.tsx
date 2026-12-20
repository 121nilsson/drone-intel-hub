import { Button } from "@/components/ui/button";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationLink,
} from "@/components/ui/pagination";
import { Progress } from "@/components/ui/progress";
import { Slider } from "@/components/ui/slider";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
const action = () => toast("Example selected");

export function SampleForm() {
  const form = useForm({ defaultValues: { name: "" } });
  return (
    <Form {...form}>
      <form className="space-y-3" onSubmit={form.handleSubmit(action)}>
        <FormField
          control={form.control}
          name="name"
          rules={{ required: "Enter a name." }}
          render={({ field }) => (
            <FormItem>
              <FormLabel>Name</FormLabel>
              <FormControl>
                <Input {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <Button type="submit">Validate</Button>
      </form>
    </Form>
  );
}
export function Pages() {
  const [page, set] = useState(1);
  return (
    <Pagination>
      <PaginationContent>
        {[1, 2, 3].map((n) => (
          <PaginationItem key={n}>
            <PaginationLink
              href="#"
              onClick={(e) => {
                e.preventDefault();
                set(n);
              }}
              isActive={n === page}
            >
              {n}
            </PaginationLink>
          </PaginationItem>
        ))}
      </PaginationContent>
    </Pagination>
  );
}
export function Range() {
  const [n, set] = useState(60);
  return (
    <>
      <Slider aria-label="Sample progress" value={[n]} onValueChange={(v) => set(v[0] ?? 0)} />
      <Progress aria-label="Sample completion" value={n} />
      <p>{n}%</p>
    </>
  );
}

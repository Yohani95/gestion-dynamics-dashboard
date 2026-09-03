import HermesNav from "./components/HermesNav";

export default function HermesLayout({ children }: { children: React.ReactNode }) {
  return <div className="space-y-2"><HermesNav />{children}</div>;
}

import HermesNav from "./components/HermesNav";
import { HermesViewStateProvider } from "./components/HermesViewState";

export default function HermesLayout({ children }: { children: React.ReactNode }) {
  return (
    <HermesViewStateProvider>
      <div className="space-y-2">
        <HermesNav />
        {children}
      </div>
    </HermesViewStateProvider>
  );
}

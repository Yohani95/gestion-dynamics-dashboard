import MeliNav from "./components/MeliNav";
import { MeliAccountProvider } from "./components/MeliAccountContext";

export default function MeliReturnsLayout({ children }: { children: React.ReactNode }) {
  return <MeliAccountProvider><div className="space-y-2"><MeliNav />{children}</div></MeliAccountProvider>;
}

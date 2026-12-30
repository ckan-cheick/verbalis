import { Footer } from "@/components/footer";
import { Header } from "@/components/header";
import { Install } from "@/components/install";
import { Journal } from "@/components/journal";
import { Product } from "@/components/product";
import { Progress } from "@/components/progress";
import { Reveal } from "@/components/reveal";
import { Story } from "@/components/story";

export default function Page() {
  return (
    <>
      <a href="#contenu" className="button button-main fixed top-3 left-3 z-50 -translate-y-24 focus:translate-y-0">
        Aller au contenu
      </a>
      <Header />
      <main id="contenu">
        <Story />
        <Journal />
        <Product />
        <Progress />
        <Install />
      </main>
      <Footer />
      <Reveal />
    </>
  );
}

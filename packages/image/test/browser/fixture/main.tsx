import { mount } from "@zaakiyjs/dom";
import { Image } from "../../../src/index.js";
import manifest from "virtual:zaakiy-images";

const target = document.getElementById("app");
if (!target) throw new Error("Missing fixture host");
const image = manifest.images.hero!;
function Showcase() {
  return <main>
    <Image image={image} alt="Hero photograph" priority={true} sizes="320px"/>
    <div class="spacer"></div>
    <Image image={image} alt="Below fold photograph" sizes="320px"/>
  </main>;
}
const handle = mount(() => <Showcase/>, target);
(window as unknown as { __disposeImage: () => void }).__disposeImage = () => handle.dispose();

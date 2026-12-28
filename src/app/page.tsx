import { Placeholder } from "@/components/shared/placeholder";
import { getMockProgress } from "@/server/mock-progress";

export default async function Home() {
  const sample = await getMockProgress();
  return (
    <Placeholder title="EchoWeave">
      {sample && <p className="mt-6 text-sm">Muestra local · {sample.title}</p>}
    </Placeholder>
  );
}

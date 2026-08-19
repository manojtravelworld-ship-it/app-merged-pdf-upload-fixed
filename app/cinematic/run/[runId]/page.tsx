import CinematicRunLesson from "@/components/cinematic/CinematicRunLesson";

export default function CinematicRunPage({
  params,
  searchParams,
}: {
  params: { runId: string };
  searchParams?: { documentId?: string; page?: string };
}) {
  return (
    <CinematicRunLesson
      runId={params.runId}
      documentId={searchParams?.documentId}
      initialPage={searchParams?.page ? Number(searchParams.page) : undefined}
    />
  );
}

import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { StandaloneBlockoutStudio } from "@/features/blockout/StandaloneBlockoutStudio";
import {
  BLOCKOUT_PROJECT_ROUTES,
  resolveBlockoutProjectRoute,
  STUDIO_TABS_BY_PARAM,
} from "@/features/blockout/standalone-routes";

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export function generateStaticParams() {
  return BLOCKOUT_PROJECT_ROUTES.flatMap((route) => [
    { project: route.slug },
    ...(route.aliases ?? []).map((alias) => ({ project: alias })),
  ]);
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ project: string }>;
}): Promise<Metadata> {
  const { project } = await params;
  const route = resolveBlockoutProjectRoute(project);
  if (!route) {
    return { title: "Project Not Found · Carvingen" };
  }
  return {
    title: route.title,
    description: route.description,
  };
}

export default async function BlockoutProjectPage({
  params,
  searchParams,
}: {
  params: Promise<{ project: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { project } = await params;
  const route = resolveBlockoutProjectRoute(project);
  if (!route) notFound();

  const query = await searchParams;
  const tab = STUDIO_TABS_BY_PARAM[first(query.tab) ?? ""];
  const stepRaw = Number(first(query.step));
  const step = Number.isInteger(stepRaw) && stepRaw >= 1 && stepRaw <= 7 ? stepRaw : null;

  return <StandaloneBlockoutStudio preset={route.preset} initialTab={tab} initialStage={step} />;
}

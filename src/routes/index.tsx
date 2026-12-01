import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import logo from "@/assets/logo.png";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "ERP Brasilia Metais · Controle de Estoque" },
      {
        name: "description",
        content:
          "Controle de estoque na nuvem: cadastre produtos, registre entradas e saídas e acesse do celular ou do computador.",
      },
      { property: "og:title", content: "ERP Brasilia Metais · Controle de Estoque" },
      {
        property: "og:description",
        content: "Controle de estoque na nuvem, sincronizado entre celular e computador.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Landing,
});

function Landing() {
  const { session, carregando } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (session) navigate({ to: "/estoque", replace: true });
  }, [session, navigate]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-6">
      <div className="max-w-lg text-center">
        <img src={logo} alt="Brasília Metais" className="mx-auto h-28 w-28 rounded-full object-contain" />
        <h1 className="mt-4 text-3xl font-semibold tracking-tight">
          ERP - BRASILIA METAIS
        </h1>
        <p
          className="mt-3 text-2xl text-primary"
          style={{ fontFamily: '"Great Vibes", "Dancing Script", cursive' }}
        >
          Tudo posso naquele que me fortalece
        </p>
        <Button
          className="mt-6"
          size="lg"
          disabled={carregando}
          onClick={() => navigate({ to: "/auth" })}
        >
          Entrar no sistema
        </Button>
      </div>
    </main>
  );
}
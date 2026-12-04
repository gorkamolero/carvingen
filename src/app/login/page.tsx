import { loginDestination } from "@/lib/server/access";

export default async function LoginPage({ searchParams }: {
  searchParams: Promise<{ error?: string; next?: string }>;
}) {
  const { error, next } = await searchParams;
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center p-8">
      <h1 className="mb-6 text-3xl font-black">Carvingen</h1>
      <form action="/api/login" method="post" className="flex flex-col gap-4">
        <input type="hidden" name="next" value={loginDestination(next)} />
        <label htmlFor="passcode" className="font-bold">Team passcode</label>
        <input id="passcode" name="passcode" type="password" autoComplete="current-password" required
          className="border border-black bg-white px-3 py-2" />
        {error && <p role="alert">That passcode didn’t match. Try again.</p>}
        <button type="submit" className="bg-black px-4 py-2 font-bold text-white">Sign in</button>
      </form>
    </main>
  );
}

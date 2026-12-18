export const dynamic = "force-dynamic";

export default function LoginPage() {
  return (
    <div className="mx-auto flex min-h-[70dvh] max-w-sm flex-col justify-center gap-6">
      <div>
        <h1 className="text-2xl font-semibold text-ink">Fred</h1>
        <p className="mt-1 text-sm text-ink-3">
          Private to the household. Sign in with your Google account.
        </p>
      </div>
      <a
        href="/auth/start"
        className="rounded-lg bg-accent px-4 py-3 text-center font-medium text-white hover:opacity-90"
      >
        Sign in with Google
      </a>
    </div>
  );
}

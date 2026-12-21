import Image from "next/image";
import { LoginForm } from "@/components/login-form";

const LOGIN_ERRORS: Record<string, string> = {
  profile_not_found: "User profile not found. Contact an administrator.",
  account_inactive: "Your account is inactive.",
  invalid_role: "Your account has an invalid role.",
  auth_callback_failed: "Authentication failed. Please sign in again.",
  logout_failed: "Logout failed while updating attendance.",
  audit_failed: "Logout failed while recording audit log.",
};

interface LoginPageProps {
  searchParams: Promise<{ error?: string }>;
}

export default async function LoginPage(props: LoginPageProps) {
  const searchParams = await props.searchParams;
  const serverError = searchParams.error
    ? LOGIN_ERRORS[searchParams.error] ?? "An error occurred. Please try again."
    : null;

  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-4">
      <div className="mb-8 text-center">
        <Image src="/logo.png" alt="Nexone" width={64} height={64} className="mx-auto mb-4 h-16 w-16 rounded-2xl shadow-card" unoptimized />
        <h1 className="text-2xl font-semibold tracking-tight">Nexone</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Workforce management platform
        </p>
      </div>
      <LoginForm serverError={serverError} />
    </main>
  );
}

import type { AnchorHTMLAttributes, ReactNode } from "react";

export interface User {
  id: string;
  tenantId: string | null;
  workspaceName?: string | null;
  fullName: string;
  email: string;
  role: string;
  permissionCodes?: string[];
  activeRoleCode?: string | null;
}

type LinkProps = AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; children?: ReactNode };

export function Link({ href, children, onClick, ...props }: LinkProps) {
  return <a href={href} onClick={(event) => { event.preventDefault(); onClick?.(event); }} {...props}>{children}</a>;
}

export const titleCase = (value: string) =>
  value.replace(/_/g, " ").replace(/(^|\s)\S/g, (letter) => letter.toUpperCase());

export const canViewBilling = (user: User | null) =>
  Boolean(user && ["owner", "admin"].includes(user.role));

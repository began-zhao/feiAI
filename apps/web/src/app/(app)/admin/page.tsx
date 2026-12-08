import { ComingSoon } from "@/components/coming-soon";

export default function AdminPage() {
  return (
    <ComingSoon icon="settings" title="管理后台" version="v0.2">
      成员与部门、额度分配、模型供应商配置、成本看板和审计日志。v0.1 的供应商通过 .env 配置。
    </ComingSoon>
  );
}

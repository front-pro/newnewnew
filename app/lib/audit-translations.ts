const auditKazakhLabels: Record<string, string> = {
  "account.delete": "Аккаунтты жою", "account.export": "Аккаунт деректерін экспорттау",
  "admin.impersonation.start": "Пайдаланушы аккаунтына кіру", "admin.impersonation.stop": "Пайдаланушы аккаунтынан шығу",
  "admin.role_policy.update": "Рөл саясатын өзгерту", "admin.user.permissions_change": "Пайдаланушы рұқсаттарын өзгерту",
  "admin.user.reactivate": "Пайдаланушы аккаунтын қалпына келтіру", "admin.user.role_change": "Пайдаланушы рөлін өзгерту",
  "admin.user.suspend": "Пайдаланушы аккаунтын тоқтату", "approval.cancelled": "Бекітуден бас тарту",
  "approval.request": "Бекіту сұрауы", "approval.stale": "Бекіту деректері ескірген",
  "auth.change_password": "Құпиясөзді өзгерту", "auth.login": "Аккаунтқа кіру",
  "auth.login_failed": "Аккаунтқа кіру сәтсіз аяқталды", "auth.logout": "Аккаунттан шығу",
  "auth.password_reset": "Құпиясөзді қалпына келтіру", "auth.register": "Аккаунтты тіркеу",
  "auth.revoke_other_sessions": "Басқа сеанстарды аяқтау", "auth.revoke_session": "Сеансты аяқтау",
  "auth.verify_email": "Email мекенжайын растау", "document.comment": "Құжатқа пікір жазу",
  "document.deadline_update": "Құжат мерзімін өзгерту", "document.delete_permanent": "Құжатты біржола жою",
  "document.group_share": "Құжатқа топқа қолжетімділік беру", "document.group_unshare": "Топтың құжатқа қолжетімділігін қайтарып алу",
  "document.obligation_add": "Міндеттеме қосу", "document.read": "Құжатты қарау",
  "document.read_comments": "Пікірлерді қарау", "document.read_group_shares": "Топтарға берілген қолжетімділікті қарау",
  "document.read_shares": "Ортақ қолжетімділікті қарау", "document.restore": "Құжатты қалпына келтіру",
  "document.restore_version": "Құжат нұсқасын қалпына келтіру", "document.share": "Құжатқа қолжетімділік беру",
  "document.trash": "Құжатты себетке жіберу", "document.unshare": "Құжатқа қолжетімділікті қайтарып алу",
  "document.visibility_update": "Құжаттың көріну параметрін өзгерту", "membership.accept_invitation": "Шақыруды қабылдау",
  "membership.change_role": "Қатысушы рөлін өзгерту", "membership.invite": "Қатысушыны шақыру",
  "membership.remove": "Қатысушыны жою", "membership.revoke_invitation": "Шақыруды қайтарып алу",
  "workspace.create": "Жұмыс кеңістігін жасау", "workspace.group_create": "Топ жасау",
  "workspace.group_delete": "Топты жою", "workspace.group_member_add": "Топқа қатысушы қосу",
  "workspace.group_member_remove": "Топтан қатысушыны жою", "workspace.group_update": "Топты өзгерту",
  document: "Құжат", session: "Сеанс", user: "Пайдаланушы", account: "Аккаунт",
  approval: "Бекіту", workspace: "Жұмыс кеңістігі", membership: "Мүшелік", group: "Топ",
};

export function translateAuditLabel(value: string, tr: (key: string) => string, locale: string) {
  return locale === "kk" ? auditKazakhLabels[value] || value : tr(value);
}

export function auditActorName(value: string) {
  return value === "Әкімші" ? "Усенова Каракат" : value;
}

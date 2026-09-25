import { Link } from 'react-router-dom';
import { PageHeader } from '../components/PageHeader';
import { useT } from '../lib/i18n';

// Any URL no route claims. Without this, a mistyped or stale link (an old
// line id, a shared link to a page that moved) rendered an empty screen.
export function NotFoundPage() {
  const t = useT();
  return (
    <div className="opentb-scroll h-full overflow-y-auto pb-6">
      <PageHeader title={t('Page not found')} />
      <div className="max-w-md mx-auto px-4 pt-6">
        <div className="card p-5 text-center space-y-3">
          <p className="text-[14px] text-[color:var(--color-text-2)]">
            {t('This address does not lead anywhere in OpenTB.')}
          </p>
          <Link to="/" className="btn-primary inline-flex px-4 py-2 text-[13px]">
            {t('Back to the map')}
          </Link>
        </div>
      </div>
    </div>
  );
}

import type { Route } from "../lib/routing";
import { routeHref } from "../lib/routing";

type LegalRoute = Exclude<Route, "home">;

export interface LegalPageProps {
  route: LegalRoute;
  onNavigate(route: Route): void;
}

const CONTACT_URL = "https://github.com/yumedebug/PeerTalk/issues";

export function LegalPage({ route, onNavigate }: LegalPageProps) {
  const isTerms = route === "terms";
  const title = isTerms ? "利用規約" : "プライバシーポリシー";

  return (
    <div className="legal">
      <header className="legal-header">
        <a
          className="legal-brand"
          href={routeHref("home")}
          onClick={(event) => {
            event.preventDefault();
            onNavigate("home");
          }}
        >
          <span className="meet-logo" aria-hidden="true">
            <span className="meet-logo-cam" />
          </span>
          <span>PeerTalk</span>
        </a>
        <a
          className="legal-back"
          href={routeHref("home")}
          onClick={(event) => {
            event.preventDefault();
            onNavigate("home");
          }}
        >
          会議室へ戻る
        </a>
      </header>

      <main className="legal-main">
        <p className="legal-kicker">PeerTalk ポリシー</p>
        <h1>{title}</h1>
        <p className="legal-updated">最終更新: 2026年12月2日</p>

        {isTerms ? <TermsBody /> : <PrivacyBody />}

        <footer className="legal-footer">
          <button type="button" onClick={() => onNavigate(isTerms ? "privacy" : "terms")}>
            {isTerms ? "プライバシーポリシー" : "利用規約"}
          </button>
          <button type="button" onClick={() => onNavigate("home")}>
            トップへ戻る
          </button>
          <a href={CONTACT_URL} target="_blank" rel="noreferrer">
            お問い合わせ
          </a>
        </footer>
      </main>
    </div>
  );
}

function TermsBody() {
  return (
    <article className="legal-article">
      <section>
        <h2>1. サービスについて</h2>
        <p>
          PeerTalk (以下「本サービス」) は、ブラウザだけで利用できる P2P
          ビデオ会議サービスです。音声・映像は参加者のブラウザ間で直接送受信され、
          シグナリングサーバーは入退室、SDP / ICE の中継、チャット、挙手、
          リアクションの配信のみを担当します。
        </p>
        <p>
          本サービスはアカウント登録を必要としません。会議室 ID
          を知っている人が参加できます。
        </p>
      </section>

      <section>
        <h2>2. 利用条件</h2>
        <ul>
          <li>法令および公序良俗に従って利用すること。</li>
          <li>会議室 ID を共有する相手と、参加者を確認すること。</li>
          <li>カメラ・マイクの利用権限を適切に管理すること。</li>
          <li>他の参加者のプライバシーを尊重し、無断で録音・録画・配信しないこと。</li>
        </ul>
      </section>

      <section>
        <h2>3. 禁止事項</h2>
        <ul>
          <li>他人へのなりすまし、迷惑行為、ハラスメント。</li>
          <li>違法な内容の送信、著作権・肖像権・プライバシー権の侵害。</li>
          <li>本サービスの運営を妨害する行為、過度な負荷をかける行為。</li>
          <li>シグナリングサーバーや他の参加者への不正アクセス、脆弱性の悪用。</li>
          <li>本サービスを営利目的で無断転用する行為。</li>
        </ul>
      </section>

      <section>
        <h2>4. 会議の内容と保存</h2>
        <p>
          音声・映像・画面共有は P2P で送受信され、運営者のサーバーには保存されません。
          チャット、挙手、リアクションも永続化されず、会議室が終了すると失われます。
          ただし、参加者が端末や外部サービスで録音・録画した場合、そのデータは
          当該参加者の管理下にあります。
        </p>
      </section>

      <section>
        <h2>5. サービスの変更・停止</h2>
        <p>
          本サービスは予告なく内容を変更し、または提供を停止することがあります。
          無料で提供されるデモ環境であり、可用性・継続性は保証されません。
        </p>
      </section>

      <section>
        <h2>6. 免責</h2>
        <p>
          本サービスは現状有姿で提供されます。通信環境、ブラウザ、端末、TURN
          サーバーの設定などに起因する接続不良について、運営者は責任を負いません。
          本サービスの利用により生じた損害について、法令で認められる範囲で
          責任を負わないものとします。
        </p>
      </section>

      <section>
        <h2>7. 規約の変更</h2>
        <p>
          本規約を変更する場合は、本ページに掲載します。変更後に本サービスを
          利用した場合、変更後の規約に同意したものとみなします。
        </p>
      </section>

      <section>
        <h2>8. お問い合わせ</h2>
        <p>
          本サービスに関するお問い合わせは
          <a href={CONTACT_URL} target="_blank" rel="noreferrer">
            GitHub Issues
          </a>
          までお願いします。
        </p>
      </section>
    </article>
  );
}

function PrivacyBody() {
  return (
    <article className="legal-article">
      <section>
        <h2>1. 基本方針</h2>
        <p>
          PeerTalk (以下「本サービス」) は、ビデオ会議に必要な最小限の情報だけを
          取り扱います。アカウント、広告識別子、位置情報は取得しません。
        </p>
      </section>

      <section>
        <h2>2. 取得する情報</h2>
        <ul>
          <li>表示名、会議室 ID、入室・退室の時刻。</li>
          <li>マイク・カメラ・画面共有・挙手の ON / OFF 状態。</li>
          <li>チャット本文、リアクションの絵文字、送信時刻。</li>
          <li>シグナリングに必要な接続情報 (IP アドレス、User-Agent など)。</li>
        </ul>
        <p>
          これらは会議中にメモリ上で処理され、会議室が終了すると削除されます。
          チャット履歴や会議録画の保存機能はありません。
        </p>
      </section>

      <section>
        <h2>3. 音声・映像の扱い</h2>
        <p>
          音声・映像・画面共有は WebRTC により参加者のブラウザ間で直接送受信されます。
          運営者のシグナリングサーバーを経由しません。NAT
          越えのために TURN サーバーを経由する場合でも、メディアは暗号化されたまま
          中継され、運営者が内容を閲覧することはありません。
        </p>
      </section>

      <section>
        <h2>4. ブラウザ内の保存</h2>
        <p>
          表示名と選択したレイアウトは、利便性のためにブラウザの
          <code>localStorage</code> に保存されます。これらはブラウザの設定から
          いつでも削除できます。Cookie による広告トラッキングは行いません。
        </p>
      </section>

      <section>
        <h2>5. 委託・第三者提供</h2>
        <p>
          本サービスの配信には Cloudflare Workers / Durable Objects と
          GitHub Pages を利用しています。これらの事業者は、サービス提供に必要な
          範囲でアクセスログ等を取り扱う場合があります。法令に基づく場合を除き、
          取得した情報を第三者へ販売・提供することはありません。
        </p>
      </section>

      <section>
        <h2>6. 安全管理</h2>
        <p>
          通信は HTTPS / WSS で暗号化されます。会議室 ID
          を知っている人は参加できるため、機密性の高い会議では会議室 ID
          の共有範囲にご注意ください。
        </p>
      </section>

      <section>
        <h2>7. 開示・訂正・削除</h2>
        <p>
          本サービスはアカウントを持たず、会議データを保存しないため、通常は
          開示・訂正・削除の対象となる個人データを保持していません。
          ご質問がある場合はお問い合わせください。
        </p>
      </section>

      <section>
        <h2>8. ポリシーの変更</h2>
        <p>
          本ポリシーを変更する場合は、本ページに掲載します。重要な変更がある場合は
          本サービス上でお知らせします。
        </p>
      </section>

      <section>
        <h2>9. お問い合わせ</h2>
        <p>
          プライバシーに関するお問い合わせは
          <a href={CONTACT_URL} target="_blank" rel="noreferrer">
            GitHub Issues
          </a>
          までお願いします。
        </p>
      </section>
    </article>
  );
}

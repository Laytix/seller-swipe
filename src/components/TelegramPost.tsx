import { useEffect, useRef } from 'react';
import { isUsername } from '../lib/util';

/**
 * Telegram's official post widget (https://core.telegram.org/widgets/post) for a message in a
 * PUBLIC group or channel. It shows the post as Telegram does, with the author's profile photo
 * and any pictures, without leaving the app. Private groups can't be embedded.
 */
export function TelegramPost({ username, messageId, dark }: { username: string; messageId: number; dark: boolean }) {
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = box.current;
    if (!el || !isUsername(username) || !Number.isInteger(messageId)) return;
    const script = document.createElement('script');
    script.async = true;
    script.src = 'https://telegram.org/js/telegram-widget.js?22';
    script.dataset.telegramPost = `${username}/${messageId}`;
    script.dataset.width = '100%';
    script.dataset.userpic = 'true';
    if (dark) script.dataset.dark = '1';
    el.appendChild(script);
    return () => { el.replaceChildren(); };
  }, [username, messageId, dark]);

  return <div className="tg-embed" ref={box} />;
}

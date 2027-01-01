import React, { useState } from 'react'
import {
  X,
  HelpCircle,
  Lock,
  Key,
  Shield,
  AlertTriangle,
  Info
} from 'lucide-react'
import './FAQ.css'

function FAQ () {
  const [showFAQ, setShowFAQ] = useState(false)

  const faqSections = [
    {
      icon: Lock,
      title: 'End-to-End Encryption (E2EE)',
      content: [
        {
          question: 'What does End-to-End Encryption mean?',
          answer:
            'End-to-End Encryption (E2EE) means that your messages are encrypted on your device before being sent and can only be decrypted by the recipient. Nobody else - not even the server administrators - can read your messages.'
        },
        {
          question: 'How does it work?',
          answer:
            "When you set up E2EE, your device generates a unique pair of cryptographic keys: a public key (shared with others) and a private key (kept secret on your device). Every chat has a key that encrypts its messages. That key is encrypted with the public key of each member, so only their private keys can open it."
        },
        {
          question: 'What is encrypted?',
          answer:
            'Messages, polls, voice memos, photos, videos and files with their names are encrypted. Names of files sent from older versions of the app are not. The server can also read the names of rooms, the type and size of files, profile and room photos, reactions, who writes to whom and when, and the links it makes previews for.'
        }
      ]
    },
    {
      icon: Key,
      title: '24-Word Recovery Phrase',
      content: [
        {
          question: 'What is the 24-word recovery phrase?',
          answer:
            "Your 24-word recovery phrase (also called a seed phrase or mnemonic) is a human-readable backup of your encryption keys. It's generated using the BIP39 standard, the same system used by cryptocurrency wallets."
        },
        {
          question: 'Why is it so important?',
          answer:
            'Your recovery phrase restores your encryption keys if you lose access to your device, clear your browser data, or switch browsers. Without it, a backup file of your keys or another device you are signed in on, your encrypted messages will be permanently inaccessible. Resetting your password does not bring them back.'
        },
        {
          question: 'Where should I store it?',
          answer:
            'Write it down on paper and store it in a secure location like a safe. NEVER store it digitally (screenshots, cloud storage, email, etc.) as this defeats the purpose of encryption. Anyone with access to your recovery phrase can decrypt all your messages.'
        },
        {
          question: 'Can I change my recovery phrase?',
          answer:
            'Yes. Open your profile, select "Encryption key backup", then "Recovery phrase", and generate a new one. Your keys and messages stay the same, and the old phrase stops working for new sign-ins.'
        }
      ]
    },
    {
      icon: Shield,
      title: 'Your Privacy & Security',
      content: [
        {
          question: 'What data does the server store?',
          answer:
            'The server stores: encrypted messages and files (unreadable), your username, email, hashed password, profile, public encryption key, and private key, which is encrypted with your recovery phrase. It also stores your rooms with their names and members, and reactions. The server NEVER has access to your unencrypted messages or your recovery phrase.'
        },
        {
          question: 'Can I trust the server?',
          answer:
            "E2EE is designed so you don't have to trust the server. Even if the server is compromised, your messages remain encrypted and unreadable without your private keys. This is the fundamental principle of zero-knowledge encryption."
        },
        {
          question: 'What about group chats?',
          answer:
            'Group chats use shared encryption keys that are distributed securely to all members. When someone joins or leaves a group, the encryption key is rotated to ensure forward and backward secrecy.'
        }
      ]
    },
    {
      icon: AlertTriangle,
      title: 'What Admins CANNOT Do',
      content: [
        {
          question: 'Can admins recover my lost recovery phrase?',
          answer:
            'No. Your recovery phrase is generated on your device and is never sent to the server. Admins have no way to retrieve or reset it.'
        },
        {
          question: 'Can admins read my messages?',
          answer:
            'No. All messages are encrypted on your device before being sent. The server only stores encrypted data that is unreadable without your private keys.'
        },
        {
          question: 'Can admins reset my password if I forget it?',
          answer:
            'Not alone. An admin gives you a code to choose a new password. To use it, you also need your authenticator app or, if you do not use one, your recovery phrase.'
        },
        {
          question: 'What if I lose both my password and recovery phrase?',
          answer:
            'Unfortunately, your encrypted messages will be permanently inaccessible. This is the security tradeoff of true E2EE - even admins cannot bypass it. An admin can reset your account, so you keep your name and rooms and start with new keys. Others then see a warning that your key changed.'
        }
      ]
    },
    {
      icon: Info,
      title: 'Best Practices',
      content: [
        {
          question: 'How can I stay secure?',
          answer:
            'Always keep your recovery phrase written down in a secure physical location. Use a strong, unique password for your account. Never share your recovery phrase with anyone. Regularly back up your encryption keys under "Encryption key backup" in your profile.'
        },
        {
          question: 'What should I do if I suspect my account is compromised?',
          answer:
            'Immediately change your password. Consider generating new encryption keys (note: this makes old messages unreadable). Contact an administrator if you notice suspicious activity.'
        },
        {
          question: 'Can I use this app on multiple devices?',
          answer:
            "Yes, but you'll need to import your recovery phrase on each device to access your encrypted messages. Each device will have its own local copy of your encryption keys."
        }
      ]
    }
  ]

  return (
    <>
      <button
        className='faq-button'
        onClick={() => setShowFAQ(true)}
        title='Privacy & Security FAQ'
      >
        <HelpCircle size={24} /> Privacy
      </button>

      {showFAQ && (
        <div className='faq-modal-overlay' onClick={() => setShowFAQ(false)}>
          <div className='faq-modal' onClick={e => e.stopPropagation()}>
            <div className='faq-header'>
              <h2>
                <Lock size={24} />
                Privacy & Security FAQ
              </h2>
              <button className='faq-close' onClick={() => setShowFAQ(false)}>
                <X size={24} />
              </button>
            </div>

            <div className='faq-content'>
              {faqSections.map((section, sectionIdx) => (
                <div key={sectionIdx} className='faq-section'>
                  <div className='faq-section-header'>
                    <section.icon size={20} className='faq-section-icon' />
                    <h3>{section.title}</h3>
                  </div>

                  <div className='faq-items'>
                    {section.content.map((item, itemIdx) => (
                      <div key={itemIdx} className='faq-item'>
                        <h4 className='faq-question'>{item.question}</h4>
                        <p className='faq-answer'>{item.answer}</p>
                      </div>
                    ))}
                  </div>
                </div>
              ))}

              <div className='faq-footer-note'>
                <Info size={16} />
                <p>
                  <strong>Remember:</strong> Your 24-word recovery phrase is the
                  master key to all your encrypted data. Treat it with the same
                  care you would treat your most valuable possession. Once lost,
                  it cannot be recovered by anyone.
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

export default FAQ

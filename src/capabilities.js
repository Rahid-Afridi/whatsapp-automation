export const handoffs = {
  account_security: ['Account access', 'Use Account or Linked devices. Complete security and identity checks inside WhatsApp.'],
  account_profile: ['Profile and phone number', 'Open Account or your profile. Confirm the current number and intended change.'],
  chat_change: ['Pin, archive, mute or mark unread', 'Open the chat and verify the selected account and recipient before changing chat state.'],
  message_change: ['Edit, forward, star or delete a message', 'Locate the exact message. Review the recipient and the scope of the change, then apply it in WhatsApp.'],
  personal_message: ['Send a message from a personal account', 'Open the verified recipient’s chat. Review the approved draft and sending account before sending in WhatsApp.'],
  native_media: ['Share attachments, voice notes, polls or stickers', 'Open the verified chat, select the attachment type and preview what the recipient will receive.'],
  contact_block: ['Block or unblock a contact', 'Open the contact, verify their number and apply the approved block setting.'],
  contact_change: ['Add or update contacts', 'Verify identity and consent before changing your device or WhatsApp contacts.'],
  group_change: ['Groups and communities', 'Open the verified group or community as an authorized administrator. Review the proposed change and affected members.'],
  group_publish: ['Group message or announcement', 'Verify the group and audience before posting the approved announcement.'],
  publish_status: ['Status and channels', 'Review visibility, audience and content, then publish from WhatsApp at the scheduled time.'],
  status_change: ['Review or remove a status or channel update', 'Open the verified update and confirm the scope of the requested change.'],
  call: ['Voice or video call', 'Confirm the contact and any applicable consent, then place or handle the call in WhatsApp.'],
  privacy_setting: ['Privacy and notification settings', 'Review app settings and the effect of the change on the account. Keep protected conversations in WhatsApp.'],
  storage_setting: ['Storage, export or backup settings', 'Use WhatsApp’s storage, export or backup controls for authorized conversations. Review scope and retention before sharing or deleting data.'],
  business_settings: ['Business profile, catalog or quick replies', 'Use WhatsApp Manager or the WhatsApp Business app and verify the exact business profile or catalog before making changes.']
}

export const directChatHandoffs = new Set(['personal_message', 'chat_change', 'message_change', 'native_media', 'contact_block', 'call'])

export const messagingCapabilities = [
  ['text', 'Text and quoted replies'], ['template', 'Approved templates'], ['media', 'JPEG, PNG, PDF and MP4'],
  ['buttons', 'Interactive reply buttons'], ['list', 'Interactive lists'], ['reaction', 'Message reactions'], ['location', 'Location pins']
]

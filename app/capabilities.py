from dataclasses import dataclass


@dataclass(frozen=True)
class Operation:
    label: str
    guidance: str
    direct_chat: bool = False
    requires_consent: bool = False


OPERATIONS = {
    "personal_message": Operation("Send a personal message", "Verify the account and recipient. Review the text, then send it in WhatsApp.", True, True),
    "chat_change": Operation("Pin, archive, mute or mark unread", "Open the conversation and apply the requested change from its chat menu.", True),
    "message_change": Operation("Reply, react, edit, forward, star or delete", "Locate the exact message. Verify the target and any recipients before applying the change in WhatsApp.", True),
    "native_media": Operation("Share an attachment, voice note, poll or sticker", "Select the native control in WhatsApp and check the attachment and audience.", True, True),
    "contact_block": Operation("Block or unblock a contact", "Open contact information, verify the number and apply the approved change.", True),
    "contact_change": Operation("Add or update a contact", "Verify the contact before editing your device or WhatsApp contacts."),
    "group_change": Operation("Manage a group or community", "Open the group or community as an authorized administrator and confirm the change and affected members."),
    "group_publish": Operation("Post a group announcement", "Open the named group, verify its membership and post the approved announcement."),
    "publish_status": Operation("Publish a status or channel update", "Open Updates, verify the audience and publish the approved content."),
    "status_change": Operation("Review or remove a status or channel update", "Find the exact update in WhatsApp and review its visibility or removal."),
    "call": Operation("Place a voice or video call", "Confirm the recipient and consent, then use the call controls in WhatsApp.", True, True),
    "account_security": Operation("Manage account access or linked devices", "Perform pairing and other account security checks directly in WhatsApp."),
    "account_profile": Operation("Change profile or phone number", "Open the profile or Account settings and verify the current account before making a change."),
    "privacy_setting": Operation("Manage privacy and notifications", "Open Settings and review visibility and notification preferences."),
    "storage_setting": Operation("Manage storage, exports and backups", "Use the supported WhatsApp controls and verify the scope before deleting or exporting data."),
    "business_settings": Operation("Manage a business profile or catalog in the app", "Use the WhatsApp Business app or WhatsApp Manager for the verified profile."),
}

PHONE_PATTERN = r"^[1-9][0-9]{6,14}$"

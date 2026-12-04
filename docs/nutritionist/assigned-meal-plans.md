# Reviewed Nutrition Meal Plans

This local feature uses existing private Nutrition meal plans as the source for immutable reviewed versions. Only a nutrition professional with current approved authoring access can submit an exact template revision. An administrator reviews that frozen version; an admin cannot author or approve their own version. A source edit does not alter a submitted snapshot and requires a separate submission.

After approval, the author may assign the fixed version to currently linked members. Assignment requests are idempotent, limited to 100 selected members at a time, and do not create editable member plan copies. A later unlink does not remove a member's existing assignment. Members can read and print their own assigned versions but cannot edit them. Assigned plan records are separate from member food and water journal entries; there is no automatic logging or aggregate tracking update.

The member view checks the current account role, resource-country choice, recall state, and GYMX2 membership on every read. A country choice is a self-declaration and is not a verified-location claim. When access is denied, the server returns assignment metadata without the fixed plan body. A safety recall hides the body and cannot be reversed. Stopping new assignments leaves existing assignments available unless an administrator separately recalls that version.

The content is general nutrition education, not individualized medical advice, diagnosis, treatment, or clinical nutrition service. Saved source facts and allergen statements are copied into the fixed version; unknown nutrient values remain unknown. Food labels and allergens can change, so members should check current product labels.

The account export includes only the owner-scoped country preference, received-assignment metadata, and submitted-template metadata provided by the export RPC. It does not export the shared fixed content body through this integration.

This implementation is local and unreleased until its review and release process completes. No provider, payment, external notification, member account, or production operation is part of this feature.

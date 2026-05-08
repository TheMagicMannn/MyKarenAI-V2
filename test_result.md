#====================================================================================================
# START - Testing Protocol - DO NOT EDIT OR REMOVE THIS SECTION
#====================================================================================================

# THIS SECTION CONTAINS CRITICAL TESTING INSTRUCTIONS FOR BOTH AGENTS
# BOTH MAIN_AGENT AND TESTING_AGENT MUST PRESERVE THIS ENTIRE BLOCK

# Communication Protocol:
# If the `testing_agent` is available, main agent should delegate all testing tasks to it.
#
# You have access to a file called `test_result.md`. This file contains the complete testing state
# and history, and is the primary means of communication between main and the testing agent.
#
# Main and testing agents must follow this exact format to maintain testing data. 
# The testing data must be entered in yaml format Below is the data structure:
# 
## user_problem_statement: {problem_statement}
## backend:
##   - task: "Task name"
##     implemented: true
##     working: true  # or false or "NA"
##     file: "file_path.py"
##     stuck_count: 0
##     priority: "high"  # or "medium" or "low"
##     needs_retesting: false
##     status_history:
##         -working: true  # or false or "NA"
##         -agent: "main"  # or "testing" or "user"
##         -comment: "Detailed comment about status"
##
## frontend:
##   - task: "Task name"
##     implemented: true
##     working: true  # or false or "NA"
##     file: "file_path.js"
##     stuck_count: 0
##     priority: "high"  # or "medium" or "low"
##     needs_retesting: false
##     status_history:
##         -working: true  # or false or "NA"
##         -agent: "main"  # or "testing" or "user"
##         -comment: "Detailed comment about status"
##
## metadata:
##   created_by: "main_agent"
##   version: "1.0"
##   test_sequence: 0
##   run_ui: false
##
## test_plan:
##   current_focus:
##     - "Task name 1"
##     - "Task name 2"
##   stuck_tasks:
##     - "Task name with persistent issues"
##   test_all: false
##   test_priority: "high_first"  # or "sequential" or "stuck_first"
##
## agent_communication:
##     -agent: "main"  # or "testing" or "user"
##     -message: "Communication message between agents"

# Protocol Guidelines for Main agent
#
# 1. Update Test Result File Before Testing:
#    - Main agent must always update the `test_result.md` file before calling the testing agent
#    - Add implementation details to the status_history
#    - Set `needs_retesting` to true for tasks that need testing
#    - Update the `test_plan` section to guide testing priorities
#    - Add a message to `agent_communication` explaining what you've done
#
# 2. Incorporate User Feedback:
#    - When a user provides feedback that something is or isn't working, add this information to the relevant task's status_history
#    - Update the working status based on user feedback
#    - If a user reports an issue with a task that was marked as working, increment the stuck_count
#    - Whenever user reports issue in the app, if we have testing agent and task_result.md file so find the appropriate task for that and append in status_history of that task to contain the user concern and problem as well 
#
# 3. Track Stuck Tasks:
#    - Monitor which tasks have high stuck_count values or where you are fixing same issue again and again, analyze that when you read task_result.md
#    - For persistent issues, use websearch tool to find solutions
#    - Pay special attention to tasks in the stuck_tasks list
#    - When you fix an issue with a stuck task, don't reset the stuck_count until the testing agent confirms it's working
#
# 4. Provide Context to Testing Agent:
#    - When calling the testing agent, provide clear instructions about:
#      - Which tasks need testing (reference the test_plan)
#      - Any authentication details or configuration needed
#      - Specific test scenarios to focus on
#      - Any known issues or edge cases to verify
#
# 5. Call the testing agent with specific instructions referring to test_result.md
#
# IMPORTANT: Main agent must ALWAYS update test_result.md BEFORE calling the testing agent, as it relies on this file to understand what to test next.

#====================================================================================================
# END - Testing Protocol - DO NOT EDIT OR REMOVE THIS SECTION
#====================================================================================================



#====================================================================================================
# Testing Data - Main Agent and testing sub agent both should log testing data below this section
#====================================================================================================

user_problem_statement: |
  MyKaren — self-help consumer & family justice mobile app. Generates legal/complaint
  letters using AI. Includes JWT auth, paywall, letter history, custody copilot, PDF export,
  cloud OCR scanner, Document Vault (multi-format file uploads), and Account/Personal Details
  that auto-inject into AI letters.

backend:
  - task: "Document Vault APIs (analyze / save / list / get / delete / rename)"
    implemented: true
    working: true
    file: "/app/backend/server.py"
    stuck_count: 0
    priority: "high"
    needs_retesting: false
    status_history:
        -working: "NA"
        -agent: "main"
        -comment: |
            Vault endpoints exist: POST /api/vault/analyze (image via GPT-4o vision OR pdf/docx/xlsx via PyPDF2/python-docx/openpyxl + GPT-4o-mini),
            POST /api/vault/save, GET /api/vault/documents, GET /api/vault/documents/{id},
            DELETE /api/vault/documents/{id}, PATCH /api/vault/documents/{id} (rename).
            Need full happy-path + auth checks + ownership isolation tests.
        -working: true
        -agent: "testing"
        -comment: |
            All Vault endpoints validated end-to-end via /app/backend_test.py.
            Verified: empty list returns []; POST /vault/save creates doc with id and full
            payload (name, document_type, key_clauses, parties, important_dates,
            financial_figures); GET list returns the saved doc; GET /vault/documents/{id}
            returns the exact doc; PATCH rename → name persists on subsequent GET; DELETE
            → 200 then GET → 404. Auth check: every vault endpoint returns 401 when called
            without a Bearer token. Ownership isolation: Registered second user, verified
            GET / PATCH / DELETE on another user's doc all return 404 (not 200/403). Vault
            analyze with a fake-PDF base64 returns 422 ("Could not extract text...") as
            expected — no 500. All checks PASS.

  - task: "User Profile Personal Info (auto-injected into letters)"
    implemented: true
    working: true
    file: "/app/backend/server.py"
    stuck_count: 0
    priority: "high"
    needs_retesting: false
    status_history:
        -working: "NA"
        -agent: "main"
        -comment: |
            GET /api/users/profile and PUT /api/users/profile manage personal_info
            (full_name, phone, address_line_1/2, city, state, postcode, country).
            Letter generate endpoint now prepends a "SENDER DETAILS" block built from
            personal_info before calling OpenAI. Need to verify the personal info round-trips
            and is reflected in generated letters.
        -working: true
        -agent: "testing"
        -comment: |
            GET /api/users/profile returns the expected shape (id, email, full_name,
            subscription_tier, letter_credits, personal_info dict). PUT /api/users/profile
            with the full UK address payload returns 200 with full_name promoted to top
            level and all sub-fields nested under personal_info. Persistence confirmed via
            follow-up GET. Partial update (only city → "Manchester") preserves all other
            fields (phone, address_line_1, postcode, state, country). Auth check: GET
            without token → 401. Personal info auto-injection verified in letter generation
            below — full_name, address_line_1, city, and postcode all appeared verbatim in
            generated letter text.

  - task: "Letter generation enriched with attached document_context"
    implemented: true
    working: true
    file: "/app/backend/server.py"
    stuck_count: 0
    priority: "high"
    needs_retesting: false
    status_history:
        -working: true
        -agent: "main"
        -comment: |
            Existing /api/letters/generate already accepts form_data.document_context and
            appends it to the OpenAI user message. Frontend now sends aggregated context
            from MULTIPLE attachments (scan + multi-vault). Verify the API still returns 200
            with rich form_data containing document_context (length up to 4000 chars).
        -working: true
        -agent: "testing"
        -comment: |
            POST /api/letters/generate with category="flight" and a form_data containing
            document_context returned 200 with a 2041-char letter_text. Output references
            the user's personal info (matched: "jane doe", "london", "sw1a 2aa",
            "10 downing st") AND the document context (matched: "eu261", "ec 261",
            "14 days"). GET /api/letters/history returns the new letter; GET
            /api/letters/{id} returns 200. Credits flow works: POST /api/credits/add
            increments to 6. End-to-end personal-info + document_context flow is healthy.

frontend:
  - task: "Bottom tabs reorganised: Home / My Vault / Activity / Settings"
    implemented: true
    working: "NA"
    file: "/app/frontend/app/(tabs)/_layout.tsx"
    stuck_count: 0
    priority: "high"
    needs_retesting: false
    status_history:
        -working: "NA"
        -agent: "main"
        -comment: "Account moved out of tabs into top-level /account route reachable via Settings."

  - task: "Account / Personal Details screen accessed from Settings"
    implemented: true
    working: "NA"
    file: "/app/frontend/app/account.tsx"
    stuck_count: 0
    priority: "high"
    needs_retesting: false
    status_history:
        -working: "NA"
        -agent: "main"
        -comment: "Settings now has a 'Personal Details' link that opens the standalone /account screen with back button."

  - task: "Scanner: Save to Vault flow (modal w/ name)"
    implemented: true
    working: "NA"
    file: "/app/frontend/app/scanner.tsx"
    stuck_count: 0
    priority: "high"
    needs_retesting: false
    status_history:
        -working: "NA"
        -agent: "main"
        -comment: "After OCR, two CTAs: Use in Letter / Save to Vault. Save opens modal with editable name pre-filled from doc type."

  - task: "Interview screen: multi-attach Vault picker + scan attachment"
    implemented: true
    working: "NA"
    file: "/app/frontend/app/interview/[category].tsx"
    stuck_count: 0
    priority: "high"
    needs_retesting: false
    status_history:
        -working: "NA"
        -agent: "main"
        -comment: |
            Replaced single-doc scan banner with unified Attachments architecture.
            Two buttons: 'Scan New' and 'From Vault (N)'. Bottom sheet vault picker
            allows multi-select with checkboxes. Selected attachments render as
            removable chips. Aggregated document_context is built and sent to backend.

metadata:
  created_by: "main_agent"
  version: "1.3"
  test_sequence: 3
  run_ui: false

test_plan:
  current_focus: []
  stuck_tasks: []
  test_all: false
  test_priority: "high_first"

agent_communication:
    -agent: "main"
    -message: |
        Phase: Document Vault + Account Personal Details fully wired up on the frontend
        per user spec — tab order: Home / My Vault / Activity / Settings, with Account
        moved into Settings. Scanner now offers Save-to-Vault (with name modal) AND
        Use-in-Letter. Interview screen supports multi-document attachment from vault.
        Please re-test backend Vault + Profile endpoints end-to-end (auth, CRUD,
        ownership, and letter-generation containing personal info / multi-doc context).
    -agent: "testing"
    -message: |
        Backend testing complete via /app/backend_test.py — 29/29 checks PASS against
        the public EXPO_PUBLIC_BACKEND_URL.
        ✅ User Profile: GET/PUT round-trip, top-level full_name, nested personal_info,
           partial-update preserves untouched fields, 401 without token.
        ✅ Document Vault: empty list, save, list, get, patch-rename, delete, 404 after
           delete. 401 without token on every endpoint. Cross-user isolation verified —
           User B gets 404 (not 200/403) on User A's doc for GET/PATCH/DELETE.
        ✅ Vault Analyze: invalid PDF base64 → 422 (not 500), 401 without token.
        ✅ Letter generation: returns 200, letter_text length ~2000 chars, contains the
           user's full_name, address line, city and postcode AND the document_context
           clauses ("EU261", "EC 261", "14 days"). Letter saved to history and
           retrievable by id. /api/credits/add works.
        No critical issues. Main agent can summarise and finish.

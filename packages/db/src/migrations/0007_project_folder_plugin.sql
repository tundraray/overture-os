-- Custom SQL migration file, put your code below! --
-- The shipped plugin "Project folder": its app with the actions that run on the user's computer, and the first release.
INSERT INTO "app"."agents" ("id", "kind", "name", "description", "offer_in_chat", "builtin_key", "plugin_id") VALUES
  ('ba36af45-0c0f-4d6d-86bb-e4b472ad8db6', 'plugin', 'Project folder', 'Works with the files and programs of the project folder on your computer: finds, reads and writes files, runs programs, adds files to the conversation and shows uncommitted changes.', true, 'project_folder', NULL),
  ('3eb3ec1a-e0ab-41bc-9b2f-a992c7b40605', 'app', 'Project folder', 'The files, programs and uncommitted changes of the project folder.', true, NULL, 'ba36af45-0c0f-4d6d-86bb-e4b472ad8db6');--> statement-breakpoint
INSERT INTO "app"."agent_versions" ("id", "agent_id", "number", "content") VALUES
  ('ce096e5c-de37-4ab4-b2de-a85eab731129', '3eb3ec1a-e0ab-41bc-9b2f-a992c7b40605', 1, $content${
  "program": "root = App(\"Project folder\", [changes])\nlist = Query(\"list_changes\", {}, {repository: false})\nchanges = FolderChanges(list, \"add_file\")",
  "functions": [],
  "actions": [
    {
      "name": "find_files",
      "title": "Find files",
      "description": "Finds files in the project folder on the user's computer by a mask of the path and, when text is given, the lines that hold the text. Returns up to 200 entries: the path, and for a text search the number of the line and the line itself. Names that start with a dot are found only when the mask names them, such as .github/**. Service folders such as .git and node_modules are skipped. incomplete is true when the search stopped at a limit: narrow the mask then.",
      "inputs": [
        {
          "name": "pattern",
          "description": "A glob mask of the path relative to the project folder, such as **/*.csv; no .. and no absolute path.",
          "type": "string"
        },
        {
          "name": "text",
          "description": "The text to find in the files; an empty string to find by the path alone.",
          "type": "string"
        }
      ],
      "changes": false,
      "executor": "local",
      "requires": [],
      "timeoutSeconds": 30
    },
    {
      "name": "read_file",
      "title": "Read file",
      "description": "Returns the text of a file of the project folder on the user's computer. A binary file and a file over 512 KB are not read: add such a file to the conversation with add_file.",
      "inputs": [
        {
          "name": "path",
          "description": "The path relative to the project folder, its parts divided by /.",
          "type": "string"
        }
      ],
      "changes": false,
      "executor": "local",
      "requires": [],
      "timeoutSeconds": 30
    },
    {
      "name": "write_file",
      "title": "Write file",
      "description": "Changes a file of the project folder on the user's computer after the user agrees. With a non-empty replace it puts text in the place of that fragment, which must stand in the file exactly once: read the file first and take enough of the text around the change. With an empty replace it creates a new file with text, its missing folders too, and fails when the file exists.",
      "inputs": [
        {
          "name": "path",
          "description": "The path relative to the project folder, its parts divided by /.",
          "type": "string"
        },
        {
          "name": "replace",
          "description": "The exact fragment of the file to replace; an empty string to create a new file.",
          "type": "string"
        },
        {
          "name": "text",
          "description": "The text that takes the place of the fragment, or the whole text of the new file.",
          "type": "string"
        }
      ],
      "changes": true,
      "executor": "local",
      "requires": [],
      "timeoutSeconds": 30
    },
    {
      "name": "run_program",
      "title": "Run program",
      "description": "Runs one command line in the system shell of the user's computer, cmd on Windows, after the user agrees; the working folder is the project folder. Returns the exit code and the output, of a long one the last 512 KB. The program gets no input and is stopped after 10 minutes: do not start servers or watch modes.",
      "inputs": [
        {
          "name": "command",
          "description": "The whole command line, as the user would type it in the project folder.",
          "type": "string"
        }
      ],
      "changes": true,
      "grantBy": "command",
      "executor": "local",
      "requires": [],
      "timeoutSeconds": 600
    },
    {
      "name": "add_file",
      "title": "Add file to conversation",
      "description": "Adds a file of the project folder on the user's computer to the conversation, a binary one too; the user and you then open it as any other file of the conversation.",
      "inputs": [
        {
          "name": "path",
          "description": "The path relative to the project folder, its parts divided by /.",
          "type": "string"
        }
      ],
      "changes": false,
      "executor": "local",
      "requires": [],
      "timeoutSeconds": 30
    },
    {
      "name": "list_changes",
      "title": "List changes",
      "description": "Returns the uncommitted changes of the project folder on the user's computer as git sees them: up to 200 files, each added, modified, deleted or renamed, and how many more there are. repository is false when the folder is not under git.",
      "inputs": [],
      "changes": false,
      "executor": "local",
      "requires": [
        "git"
      ],
      "timeoutSeconds": 30
    }
  ]
}$content$::jsonb),
  ('8c4deff5-c0a8-4d67-9a2f-5e8e5c41fd2a', 'ba36af45-0c0f-4d6d-86bb-e4b472ad8db6', 1, $content${
  "records": [
    {
      "recordId": "3eb3ec1a-e0ab-41bc-9b2f-a992c7b40605",
      "versionId": "ce096e5c-de37-4ab4-b2de-a85eab731129"
    }
  ],
  "servers": []
}$content$::jsonb);--> statement-breakpoint
UPDATE "app"."agents" SET "active_version_id" = "v"."id" FROM "app"."agent_versions" "v" WHERE "v"."agent_id" = "agents"."id" AND "agents"."id" IN ('ba36af45-0c0f-4d6d-86bb-e4b472ad8db6', '3eb3ec1a-e0ab-41bc-9b2f-a992c7b40605');

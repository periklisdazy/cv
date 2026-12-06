/*
 * The problems a build finds, each with the file and line it comes from, so that a typing slip in
 * content/ is reported where it was made. An error stops the build; a note is only printed.
 */
export class Problems {
  constructor() {
    this.errors = [];
    this.notes = [];
  }

  error(file, line, message) {
    this.errors.push({ file, line, message });
  }

  note(file, line, message) {
    this.notes.push({ file, line, message });
  }

  /** Prints the notes, then the errors; true if there is no error. */
  report(log = console) {
    const place = ({ file, line }) => (line ? `${file}:${line}` : file);
    for (const note of this.notes) log.log(`note: ${place(note)}: ${note.message}`);
    for (const error of this.errors) log.error(`error: ${place(error)}: ${error.message}`);
    return this.errors.length === 0;
  }
}
